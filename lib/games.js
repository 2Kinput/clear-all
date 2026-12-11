// Scripts PowerShell da aba "Jogos & Turbo".
// Observação: evitar crase (`) e "${" fora das interpolações, por serem especiais em template strings.
const { psq } = require('./ps');

const NVSMI = String.raw`
function Get-NvSmi {
  $c = Get-Command nvidia-smi -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.Source }
  foreach ($p in @((Join-Path $env:ProgramFiles 'NVIDIA Corporation\NVSMI\nvidia-smi.exe'), (Join-Path $env:windir 'System32\nvidia-smi.exe'))) { if (Test-Path -LiteralPath $p) { return $p } }
  return $null
}
`;

/* ---------------- Monitor de gargalos (fica rodando) ---------------- */

function monitor(appPid) {
  return NVSMI + String.raw`
$appPid = [int]${Number(appPid) || 0}
$ignore = @('dwm','explorer','csrss','System','Idle','svchost','audiodg','ShellExperienceHost','StartMenuExperienceHost','SearchHost','TextInputHost','msedgewebview2','Widgets','LockApp','powershell','electron','Clear All')
$vramTotal = 0
Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' -ErrorAction SilentlyContinue | ForEach-Object {
  $v = $_.'HardwareInformation.qwMemorySize'
  if ($v -and [double]$v -gt $vramTotal) { $vramTotal = [double]$v }
}
$nv = Get-NvSmi
$memTotal = [double](Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
while ($true) {
  $eng = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue)
  $byEngine = @{}
  $byPid = @{}
  foreach ($e in $eng) {
    $u = [double]$e.UtilizationPercentage
    if ($u -le 0) { continue }
    $m = [regex]::Match([string]$e.Name, 'pid_(\d+)_(luid_[^_]+_[^_]+)_phys_(\d+)_eng_(\d+)_engtype_(.+)$')
    if (-not $m.Success) { continue }
    $key = $m.Groups[2].Value + '|' + $m.Groups[4].Value
    $byEngine[$key] = [double]$byEngine[$key] + $u
    $type = $m.Groups[5].Value
    if ($type -match '3D|Compute|Graphics') {
      $p = [int]$m.Groups[1].Value
      $byPid[$p] = [double]$byPid[$p] + $u
    }
  }
  $gpu = 0
  foreach ($v in $byEngine.Values) { if ($v -gt $gpu) { $gpu = $v } }
  if ($gpu -gt 100) { $gpu = 100 }

  $vramUsed = 0
  Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction SilentlyContinue | ForEach-Object { if ([double]$_.DedicatedUsage -gt $vramUsed) { $vramUsed = [double]$_.DedicatedUsage } }

  $cpuRows = @(Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -ErrorAction SilentlyContinue)
  $cores = @($cpuRows | Where-Object { $_.Name -ne '_Total' } | Sort-Object { [int]$_.Name } | ForEach-Object { [int]$_.PercentProcessorTime })
  $tot = $cpuRows | Where-Object { $_.Name -eq '_Total' } | Select-Object -First 1
  $os = Get-CimInstance Win32_OperatingSystem
  $memUsed = $memTotal - ([double]$os.FreePhysicalMemory * 1024)

  $game = $null
  foreach ($kv in ($byPid.GetEnumerator() | Sort-Object Value -Descending)) {
    if ($kv.Key -eq $appPid) { continue }
    $proc = Get-Process -Id $kv.Key -ErrorAction SilentlyContinue
    if (-not $proc) { continue }
    if ($ignore -contains $proc.ProcessName) { continue }
    if ($kv.Value -lt 3) { break }
    $path = $null
    try { $path = $proc.Path } catch {}
    $pcpu = 0
    $pp = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter ("IDProcess=" + $kv.Key) -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($pp) { $pcpu = [math]::Round([double]$pp.PercentProcessorTime / [Environment]::ProcessorCount, 1) }
    $game = [ordered]@{ pid = [int]$kv.Key; name = [string]$proc.ProcessName; title = [string]$proc.MainWindowTitle; path = [string]$path; gpu = [math]::Round([double]$kv.Value, 1); cpu = $pcpu; mem = [double]$proc.WorkingSet64 }
    break
  }

  $nvData = $null
  if ($nv) {
    $line = & $nv --query-gpu=utilization.gpu,temperature.gpu,clocks.gr,clocks.mem,power.draw,memory.used,memory.total --format=csv,noheader,nounits 2>$null | Select-Object -First 1
    if ($line) {
      $f = @(([string]$line).Split(',') | ForEach-Object { $_.Trim() })
      $nvData = [ordered]@{ util = $f[0]; temp = $f[1]; clock = $f[2]; memClock = $f[3]; power = $f[4]; memUsed = $f[5]; memTotal = $f[6] }
    }
  }

  $sample = [ordered]@{
    t = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    cpu = [int]$tot.PercentProcessorTime; cores = $cores
    gpu = [math]::Round($gpu, 1)
    vramUsed = $vramUsed; vramTotal = $vramTotal
    memUsed = $memUsed; memTotal = $memTotal
    game = $game; nv = $nvData
  }
  Write-Output ('@@L@@' + (ConvertTo-Json -InputObject $sample -Depth 4 -Compress))
  Start-Sleep -Milliseconds 700
}
`;
}

/* ---------------- Ajustes de desempenho ---------------- */

const TWEAK_HELPERS = String.raw`
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function Get-PcVal([string]$alias) {
  $o = (powercfg /qh scheme_current sub_processor $alias) -join ' '
  $m = [regex]::Matches($o, '0x([0-9a-fA-F]{8})')
  if ($m.Count -ge 2) { return [Convert]::ToInt32($m[$m.Count - 2].Groups[1].Value, 16) }
  return $null
}
function Get-RegDword([string]$path, [string]$name, $default) {
  try { $v = (Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop).$name; return [int]$v } catch { return $default }
}
function Set-RegDword([string]$path, [string]$name, [int]$value) {
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
  New-ItemProperty -LiteralPath $path -Name $name -Value $value -PropertyType DWord -Force | Out-Null
}
function Get-ActivePlan {
  $o = (powercfg /getactivescheme) -join ' '
  $m = [regex]::Match($o, '([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})\s+\((.+?)\)')
  if ($m.Success) { return @{ guid = $m.Groups[1].Value; name = $m.Groups[2].Value } }
  return @{ guid = ''; name = '' }
}
function Get-TweakStatus {
  $plan = Get-ActivePlan
  $perfPlan = ($plan.name -match '(?i)ultimate|m[aá]ximo|alto desempenho|high performance|desempenho') -or ($plan.guid -eq '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c')
  $b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
  $hags = Get-RegDword 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode' 0
  return [ordered]@{
    isAdmin = $isAdmin
    planName = $plan.name
    perfPlan = [bool]$perfPlan
    boostMode = (Get-PcVal 'PERFBOOSTMODE')
    minState = (Get-PcVal 'PROCTHROTTLEMIN')
    maxState = (Get-PcVal 'PROCTHROTTLEMAX')
    gameMode = ((Get-RegDword 'HKCU:\Software\Microsoft\GameBar' 'AutoGameModeEnabled' 1) -eq 1)
    dvrOff = ((Get-RegDword 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled' 1) -eq 0)
    hags = ($hags -eq 2)
    hagsSupported = ($hags -ne 0)
    hasBattery = [bool]$b
    onBattery = [bool]($b -and [int]$b.BatteryStatus -ne 2)
  }
}
`;

const TWEAK_STATUS = TWEAK_HELPERS + '\n$result = Get-TweakStatus\n';

const TWEAKS = {
  perfPlan: {
    on: String.raw`
$ok = $false
$list = (powercfg /list) -join ' '
$m = [regex]::Match($list, '([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})\s+\(([^)]*(?:Ultimate|M[aá]ximo)[^)]*)\)')
if ($m.Success) { powercfg /setactive $m.Groups[1].Value | Out-Null; $ok = ($LASTEXITCODE -eq 0) }
if (-not $ok) {
  $o = (powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61) -join ' '
  $g = [regex]::Match($o, '([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})')
  if ($g.Success) { powercfg /setactive $g.Groups[1].Value | Out-Null; $ok = ($LASTEXITCODE -eq 0) }
}
if (-not $ok) { powercfg /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c 2>$null | Out-Null; $ok = ($LASTEXITCODE -eq 0) }
if (-not $ok) {
  $o = (powercfg -duplicatescheme 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c) -join ' '
  $g = [regex]::Match($o, '([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})')
  if ($g.Success) { powercfg /setactive $g.Groups[1].Value | Out-Null; $ok = ($LASTEXITCODE -eq 0) }
}
if (-not $ok) { $tweakError = 'Este PC não permite planos de alto desempenho (comum em notebooks com Modern Standby). Use “Modo de energia: Melhor desempenho” em Configurações > Sistema > Energia.' }
`,
    off: 'powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e | Out-Null',
  },
  cpuTurbo: {
    on: String.raw`
powercfg /setacvalueindex scheme_current sub_processor PERFBOOSTMODE 2 | Out-Null
powercfg /setacvalueindex scheme_current sub_processor PROCTHROTTLEMIN 100 | Out-Null
powercfg /setacvalueindex scheme_current sub_processor PROCTHROTTLEMAX 100 | Out-Null
powercfg /setactive scheme_current | Out-Null
if ($LASTEXITCODE -ne 0) { $tweakError = 'Não foi possível alterar o plano de energia (tente como administrador).' }
`,
    off: String.raw`
powercfg /setacvalueindex scheme_current sub_processor PROCTHROTTLEMIN 5 | Out-Null
powercfg /setacvalueindex scheme_current sub_processor PROCTHROTTLEMAX 100 | Out-Null
powercfg /setactive scheme_current | Out-Null
`,
  },
  gameMode: {
    on: "Set-RegDword 'HKCU:\\Software\\Microsoft\\GameBar' 'AutoGameModeEnabled' 1; Set-RegDword 'HKCU:\\Software\\Microsoft\\GameBar' 'AllowAutoGameMode' 1",
    off: "Set-RegDword 'HKCU:\\Software\\Microsoft\\GameBar' 'AutoGameModeEnabled' 0",
  },
  dvrOff: {
    on: "Set-RegDword 'HKCU:\\System\\GameConfigStore' 'GameDVR_Enabled' 0; Set-RegDword 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR' 'AppCaptureEnabled' 0",
    off: "Set-RegDword 'HKCU:\\System\\GameConfigStore' 'GameDVR_Enabled' 1; Set-RegDword 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR' 'AppCaptureEnabled' 1",
  },
  hags: {
    on: String.raw`if (-not $isAdmin) { $tweakError = 'Requer administrador.' } else { Set-RegDword 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode' 2; $needReboot = $true }`,
    off: String.raw`if (-not $isAdmin) { $tweakError = 'Requer administrador.' } else { Set-RegDword 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode' 1; $needReboot = $true }`,
  },
};

function applyTweak(id, on) {
  const t = TWEAKS[id];
  if (!t) throw new Error('Ajuste desconhecido.');
  return TWEAK_HELPERS + String.raw`
$tweakError = $null
$needReboot = $false
try {
${on ? t.on : t.off}
} catch { $tweakError = $_.Exception.Message }
$result = [ordered]@{ error = $tweakError; reboot = $needReboot; status = (Get-TweakStatus) }
`;
}

/* ---------------- Ações para o jogo detectado ---------------- */

function gpuPreference(exePath) {
  return String.raw`
$err = $null
try {
  $k = 'HKCU:\Software\Microsoft\DirectX\UserGpuPreferences'
  if (-not (Test-Path -LiteralPath $k)) { New-Item -Path $k -Force | Out-Null }
  New-ItemProperty -LiteralPath $k -Name ${psq(exePath)} -Value 'GpuPreference=2;' -PropertyType String -Force | Out-Null
} catch { $err = $_.Exception.Message }
$result = [ordered]@{ error = $err }
`;
}

function highPriority(pid) {
  return String.raw`
$err = $null
try { $p = Get-Process -Id ${Number(pid)} -ErrorAction Stop; $p.PriorityClass = 'High' } catch { $err = 'Não foi possível alterar a prioridade (jogos com anti-cheat ou executados como administrador exigem rodar o Clear All como administrador).' }
$result = [ordered]@{ error = $err }
`;
}

function backgroundApps(appPid, gamePid) {
  return String.raw`
$skip = @(${Number(appPid) || 0}, ${Number(gamePid) || 0})
$sess = (Get-Process -Id $PID).SessionId
$crit = @('explorer','dwm','csrss','winlogon','sihost','ctfmon','RuntimeBroker','SearchHost','StartMenuExperienceHost','ShellExperienceHost','TextInputHost','SecurityHealthSystray','powershell','conhost','fontdrvhost','Clear All','electron','smartscreen','dllhost','taskhostw','backgroundTaskHost','LockApp','ApplicationFrameHost','SystemSettings','UserOOBEBroker','MsMpEng','NisSrv')
$procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $sess -and $skip -notcontains $_.Id -and $crit -notcontains $_.ProcessName })
$groups = @($procs | Group-Object ProcessName | ForEach-Object {
  $first = $_.Group | Select-Object -First 1
  $path = $null; try { $path = $first.Path } catch {}
  if ($path -and $path.StartsWith($env:windir, [StringComparison]::OrdinalIgnoreCase)) { return }
  $desc = $null; try { $desc = $first.MainModule.FileVersionInfo.FileDescription } catch {}
  [ordered]@{ name = $_.Name; count = $_.Count; mem = [double](($_.Group | Measure-Object WorkingSet64 -Sum).Sum); cpu = [double](($_.Group | Measure-Object CPU -Sum).Sum); desc = [string]$desc; path = [string]$path }
})
$result = @($groups | Where-Object { $_ } | Sort-Object { $_.mem } -Descending | Select-Object -First 10)
`;
}

function closeApp(name) {
  return String.raw`
$err = $null
try { Get-Process -Name ${psq(name)} -ErrorAction Stop | Stop-Process -Force -ErrorAction Stop } catch { $err = $_.Exception.Message }
$result = [ordered]@{ error = $err }
`;
}

/* ---------------- Overclock NVIDIA (nvidia-smi) ---------------- */

const NV_INFO = NVSMI + String.raw`
$nv = Get-NvSmi
$data = $null
if ($nv) {
  $line = & $nv --query-gpu=name,driver_version,power.limit,power.default_limit,power.min_limit,power.max_limit,clocks.max.graphics,clocks.max.memory,clocks.gr,temperature.gpu --format=csv,noheader,nounits 2>$null | Select-Object -First 1
  if ($line) {
    $f = @(([string]$line).Split(',') | ForEach-Object { $_.Trim() })
    $data = [ordered]@{ name = $f[0]; driver = $f[1]; powerLimit = $f[2]; powerDefault = $f[3]; powerMin = $f[4]; powerMax = $f[5]; maxClock = $f[6]; maxMemClock = $f[7]; clock = $f[8]; temp = $f[9] }
  }
}
$result = [ordered]@{ available = [bool]$data; info = $data }
`;

function nvSet(action, a, b) {
  let args;
  if (action === 'power') {
    const w = Number(a);
    if (!(w > 0 && w < 1000)) throw new Error('Valor de energia inválido.');
    args = `-pl ${Math.round(w)}`;
  } else if (action === 'lockClock') {
    const min = Math.round(Number(a));
    const max = Math.round(Number(b));
    if (!(min > 0 && max >= min && max < 5000)) throw new Error('Faixa de clock inválida.');
    args = `-lgc ${min},${max}`;
  } else if (action === 'reset') {
    args = null;
  } else {
    throw new Error('Ação inválida.');
  }
  const body = args
    ? `$out = (& $nv ${args} 2>&1) -join ' '\n$code = $LASTEXITCODE`
    : `$o1 = (& $nv -rgc 2>&1) -join ' '\n$def = ((& $nv --query-gpu=power.default_limit --format=csv,noheader,nounits) | Select-Object -First 1).Trim()\n$o2 = (& $nv -pl $def 2>&1) -join ' '\n$out = $o1 + ' ' + $o2\n$code = $LASTEXITCODE`;
  return NVSMI + String.raw`
$nv = Get-NvSmi
if (-not $nv) { $result = [ordered]@{ error = 'nvidia-smi não encontrado. Instale o driver da NVIDIA.' } } else {
${body}
$err = $null
if ($code -ne 0 -or $out -match '(?i)not supported|insufficient|permission|error') { $err = $out.Trim() }
$result = [ordered]@{ error = $err; output = $out.Trim() }
}
`;
}

module.exports = { monitor, TWEAK_STATUS, applyTweak, TWEAKS, gpuPreference, highPriority, backgroundApps, closeApp, NV_INFO, nvSet };
