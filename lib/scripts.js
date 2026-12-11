// Scripts PowerShell usados pelo app. Cada um preenche $result.
// Observação: evitar crase (`) e "${" aqui, por serem especiais em template strings do JS.
const { psq } = require('./ps');

/* ------------------------------------------------------------------ */
/* Antivírus (Microsoft Defender)                                      */
/* ------------------------------------------------------------------ */

const AV_STATUS = String.raw`
$r = [ordered]@{ defender = $null; products = @(); threats = @(); error = $null }
try {
  $s = Get-MpComputerStatus -ErrorAction Stop
  $r.defender = [ordered]@{
    antivirusEnabled = [bool]$s.AntivirusEnabled
    realTime = [bool]$s.RealTimeProtectionEnabled
    antispyware = [bool]$s.AntispywareEnabled
    tamper = [bool]$s.IsTamperProtected
    behavior = [bool]$s.BehaviorMonitorEnabled
    signatureVersion = [string]$s.AntivirusSignatureVersion
    engineVersion = [string]$s.AMEngineVersion
    signatureAge = [int64]$s.AntivirusSignatureAge
    signatureUpdated = $(if ($s.AntivirusSignatureLastUpdated) { $s.AntivirusSignatureLastUpdated.ToString('o') } else { $null })
    quickScanAge = [int64]$s.QuickScanAge
    fullScanAge = [int64]$s.FullScanAge
    quickScanEnd = $(if ($s.QuickScanEndTime) { $s.QuickScanEndTime.ToString('o') } else { $null })
    fullScanEnd = $(if ($s.FullScanEndTime) { $s.FullScanEndTime.ToString('o') } else { $null })
    mode = [string]$s.AMRunningMode
  }
} catch { $r.error = $_.Exception.Message }

try {
  $r.products = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction Stop | ForEach-Object {
    $st = [int]$_.productState
    [ordered]@{
      name = [string]$_.displayName
      enabled = ((($st -shr 12) -band 0xF) -eq 1)
      upToDate = ((($st -shr 4) -band 0xF) -eq 0)
    }
  })
} catch {}

$names = @{}
try { Get-MpThreat -ErrorAction Stop | ForEach-Object { $names[[string]$_.ThreatID] = $_ } } catch {}
try {
  $r.threats = @(Get-MpThreatDetection -ErrorAction Stop | Sort-Object InitialDetectionTime -Descending | Select-Object -First 40 | ForEach-Object {
    $t = $names[[string]$_.ThreatID]
    [ordered]@{
      id = [string]$_.ThreatID
      name = $(if ($t) { [string]$t.ThreatName } else { 'Ameaça ' + $_.ThreatID })
      severity = $(if ($t) { [int]$t.SeverityID } else { 0 })
      status = [int]$_.ThreatStatusID
      resources = @($_.Resources | ForEach-Object { [string]$_ })
      detected = $(if ($_.InitialDetectionTime) { $_.InitialDetectionTime.ToString('o') } else { $null })
    }
  })
} catch {}
$result = $r
`;

function avScan(type, scanPath) {
  const target = type === 'CustomScan' ? ` -ScanPath ${psq(scanPath)}` : '';
  return String.raw`
$start = Get-Date
$err = $null
try { Start-MpScan -ScanType ${type}${target} -ErrorAction Stop } catch { $err = $_.Exception.Message }
$found = @()
try {
  $names = @{}
  Get-MpThreat -ErrorAction SilentlyContinue | ForEach-Object { $names[[string]$_.ThreatID] = $_.ThreatName }
  $found = @(Get-MpThreatDetection -ErrorAction Stop | Where-Object { $_.InitialDetectionTime -ge $start.AddSeconds(-10) } | ForEach-Object {
    [ordered]@{ name = [string]$names[[string]$_.ThreatID]; resources = @($_.Resources | ForEach-Object { [string]$_ }) }
  })
} catch {}
$result = [ordered]@{ error = $err; found = $found; seconds = [int]((Get-Date) - $start).TotalSeconds }
`;
}

const AV_UPDATE = String.raw`
$err = $null
try { Update-MpSignature -ErrorAction Stop } catch { $err = $_.Exception.Message }
$v = $null
try { $v = (Get-MpComputerStatus).AntivirusSignatureVersion } catch {}
$result = [ordered]@{ error = $err; version = [string]$v }
`;

const AV_REMOVE = String.raw`
$err = $null
try { Remove-MpThreat -ErrorAction Stop } catch { $err = $_.Exception.Message }
$result = [ordered]@{ error = $err }
`;

/* ------------------------------------------------------------------ */
/* Drivers                                                             */
/* ------------------------------------------------------------------ */

const DRIVERS = String.raw`
$cut = (Get-Date).AddYears(-3)
$problems = @(Get-CimInstance Win32_PnPEntity -Filter "ConfigManagerErrorCode <> 0" -ErrorAction SilentlyContinue | ForEach-Object {
  [ordered]@{ name = [string]$_.Name; id = [string]$_.PNPDeviceID; code = [int]$_.ConfigManagerErrorCode; cls = [string]$_.PNPClass }
})
$drivers = @(Get-CimInstance Win32_PnPSignedDriver -ErrorAction SilentlyContinue | Where-Object { $_.DeviceName -and $_.DriverVersion } | ForEach-Object {
  $d = $_.DriverDate
  $prov = [string]$_.DriverProviderName
  [ordered]@{
    name = [string]$_.DeviceName
    cls = [string]$_.DeviceClass
    provider = $prov
    manufacturer = [string]$_.Manufacturer
    version = [string]$_.DriverVersion
    date = $(if ($d) { $d.ToString('yyyy-MM-dd') } else { $null })
    signed = [bool]$_.IsSigned
    old = [bool]($d -and $d -lt $cut -and $prov -notmatch 'Microsoft')
  }
})
$result = [ordered]@{ problems = $problems; drivers = $drivers }
`;

const DRIVER_UPDATES = String.raw`
$list = @()
$err = $null
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $res = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
  $list = @(foreach ($u in $res.Updates) {
    [ordered]@{
      id = [string]$u.Identity.UpdateID
      title = [string]$u.Title
      manufacturer = [string]$u.DriverManufacturer
      model = [string]$u.DriverModel
      cls = [string]$u.DriverClass
      date = $(if ($u.DriverVerDate) { ([datetime]$u.DriverVerDate).ToString('yyyy-MM-dd') } else { $null })
      size = [double]$u.MaxDownloadSize
    }
  })
} catch { $err = $_.Exception.Message }
$result = [ordered]@{ updates = $list; error = $err }
`;

/* ------------------------------------------------------------------ */
/* Atividades suspeitas                                                */
/* ------------------------------------------------------------------ */

const HEURISTICS = String.raw`
$winDir = $env:windir
$sigCache = @{}
function Get-Sig([string]$path) {
  if (-not $path) { return @{ status = 'Unknown'; signer = '' } }
  if ($sigCache.ContainsKey($path)) { return $sigCache[$path] }
  $r = @{ status = 'Missing'; signer = '' }
  if (Test-Path -LiteralPath $path -PathType Leaf) {
    try {
      $s = Get-AuthenticodeSignature -LiteralPath $path -ErrorAction Stop
      $r.status = [string]$s.Status
      if ($s.SignerCertificate) {
        $m = [regex]::Match($s.SignerCertificate.Subject, 'CN="?([^,"]+)')
        if ($m.Success) { $r.signer = $m.Groups[1].Value }
      }
    } catch { $r.status = 'Unknown' }
  }
  $sigCache[$path] = $r
  return $r
}
$riskyPathRx = '(?i)\\AppData\\Local\\Temp\\|\\Windows\\Temp\\|\\Downloads\\|\\Users\\Public\\|\\\$Recycle\.Bin\\|^[a-z]:\\ProgramData\\[^\\]+\.(exe|dll|scr)$|\\AppData\\Roaming\\[^\\]+\.(exe|dll|scr)$|\\AppData\\Local\\[^\\]+\.(exe|dll|scr)$|^[a-z]:\\[^\\]+\.(exe|scr)$|\\Windows\\Fonts\\.+\.exe$'
$badCmdRx = '(?i)(\s-(e|en|enc|enco|encod|encode|encoded|encodedcommand)\s+[a-z0-9+/=]{20,}|frombase64string|downloadstring|downloadfile|invoke-expression|\biex\b|\s-w(indowstyle)?\s+h(idden)?\b|bitsadmin.+/transfer|certutil.+-urlcache|regsvr32.+/i:\s*https?|mshta(\.exe)?"?\s+"?(https?|javascript|vbscript):)'
$lolRx = '(?i)(^|\\)(powershell|pwsh|cmd|mshta|wscript|cscript|rundll32|regsvr32|certutil|bitsadmin)(\.exe)?$'

function Test-InWindows([string]$p) { return ($p -and $p.StartsWith($winDir, [StringComparison]::OrdinalIgnoreCase)) }
function Get-ExeFromCommand([string]$cmd) {
  if (-not $cmd) { return '' }
  $cmd = [Environment]::ExpandEnvironmentVariables($cmd.Trim())
  if ($cmd.StartsWith('"')) { $end = $cmd.IndexOf('"', 1); if ($end -gt 0) { return $cmd.Substring(1, $end - 1) } }
  $m = [regex]::Match($cmd, '(?i)^(.+?\.(exe|com|bat|cmd|scr|vbs|js|ps1))(\s|$)')
  if ($m.Success) { return $m.Groups[1].Value }
  return ($cmd -split '\s')[0]
}
function Resolve-Exe([string]$exe) {
  if (-not $exe) { return '' }
  $exe = [Environment]::ExpandEnvironmentVariables($exe.Trim().Trim('"'))
  if ($exe -notmatch '\\') {
    $c = Get-Command $exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
  }
  return $exe
}
function Get-Level([int]$score) { if ($score -ge 5) { 'alto' } elseif ($score -ge 3) { 'medio' } else { 'baixo' } }

# Avalia um executável + linha de comando e devolve pontuação e motivos.
function Measure-Risk([string]$exe, [string]$cmd) {
  $score = 0
  $reasons = New-Object System.Collections.ArrayList
  $sig = @{ status = ''; signer = '' }
  $risky = ($exe -match $riskyPathRx)
  # Apps da Microsoft Store (WindowsApps) são assinados por catálogo; não dá para checar arquivo a arquivo.
  $isStoreApp = ($exe -match '(?i)\\Program Files\\WindowsApps\\')
  if ($exe -and -not $isStoreApp -and ((-not (Test-InWindows $exe)) -or $risky)) { $sig = Get-Sig $exe }
  if ($sig.status -eq 'HashMismatch') { $score += 5; [void]$reasons.Add('Assinatura digital inválida (arquivo foi alterado)') }
  elseif ($sig.status -eq 'NotSigned') { $score += 2; [void]$reasons.Add('Arquivo sem assinatura digital') }
  if ($risky) {
    if ($sig.status -eq 'Valid') { $score += 1 } else { $score += 3 }
    [void]$reasons.Add('Executa a partir de pasta temporária, Downloads ou local incomum')
  }
  if ($cmd -and $cmd -match $badCmdRx) { $score += 4; [void]$reasons.Add('Linha de comando com padrão usado por malware (código oculto, download ou janela escondida)') }
  return @{ score = $score; reasons = @($reasons); signer = $sig.signer; sigStatus = $sig.status }
}
`;

function suspicious(appPid) {
  return HEURISTICS + String.raw`
$appPid = [int]${Number(appPid) || 0}
$procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)

# Ignora o próprio aplicativo e os processos filhos dele.
$own = New-Object 'System.Collections.Generic.HashSet[int]'
[void]$own.Add($appPid); [void]$own.Add([int]$PID)
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($p in $procs) {
    if (-not $own.Contains([int]$p.ProcessId) -and $own.Contains([int]$p.ParentProcessId)) { [void]$own.Add([int]$p.ProcessId); $changed = $true }
  }
}

$sysNames = @('svchost.exe','lsass.exe','csrss.exe','winlogon.exe','services.exe','smss.exe','wininit.exe','spoolsv.exe','taskhostw.exe','dwm.exe','conhost.exe','rundll32.exe','lsm.exe','explorer.exe','sihost.exe','ctfmon.exe','dllhost.exe')
$sys32 = Join-Path $winDir 'System32'
$wow = Join-Path $winDir 'SysWOW64'

$procList = New-Object System.Collections.ArrayList
foreach ($p in $procs) {
  $procId = [int]$p.ProcessId
  if ($procId -le 4 -or $own.Contains($procId)) { continue }
  $path = [string]$p.ExecutablePath
  $cmd = [string]$p.CommandLine
  $name = [string]$p.Name
  $risk = Measure-Risk $path $cmd
  $score = $risk.score
  $reasons = New-Object System.Collections.ArrayList
  foreach ($x in $risk.reasons) { [void]$reasons.Add($x) }
  if ($path -and ($sysNames -contains $name.ToLower())) {
    $dir = Split-Path $path -Parent
    $ok = ($dir -ieq $sys32) -or ($dir -ieq $wow) -or ($name -ieq 'explorer.exe' -and $dir -ieq $winDir)
    if (-not $ok) { $score += 6; [void]$reasons.Add('Usa nome de processo do Windows, mas roda fora da pasta do sistema') }
  }
  if ($score -ge 2) {
    if ($cmd.Length -gt 500) { $cmd = $cmd.Substring(0, 500) + '...' }
    [void]$procList.Add([ordered]@{
      name = $name; pid = $procId; path = $path; cmd = $cmd; score = $score; level = (Get-Level $score)
      reasons = @($reasons); signer = $risk.signer; mem = [double]$p.WorkingSetSize
    })
  }
}

$taskList = New-Object System.Collections.ArrayList
$taskTotal = 0
foreach ($t in @(Get-ScheduledTask -ErrorAction SilentlyContinue)) {
  if ([string]$t.State -eq 'Disabled') { continue }
  $taskTotal++
  $isMs = ([string]$t.TaskPath).StartsWith('\Microsoft\', [StringComparison]::OrdinalIgnoreCase)
  foreach ($a in @($t.Actions)) {
    $exeRaw = [string]$a.Execute
    if (-not $exeRaw) { continue }
    $exe = Resolve-Exe $exeRaw
    $argsTxt = [Environment]::ExpandEnvironmentVariables([string]$a.Arguments)
    $risk = Measure-Risk $exe ($exe + ' ' + $argsTxt)
    $score = $risk.score
    $reasons = New-Object System.Collections.ArrayList
    foreach ($x in $risk.reasons) { [void]$reasons.Add($x) }
    if ($argsTxt -match $riskyPathRx -and $exe -notmatch $riskyPathRx) { $score += 2; [void]$reasons.Add('Argumentos apontam para pasta temporária ou incomum') }
    if (-not $isMs -and $exe -match $lolRx) { $score += 1; [void]$reasons.Add('Tarefa de terceiros que executa interpretador de comandos/scripts') }
    if (-not $isMs -and $t.Settings -and $t.Settings.Hidden) { $score += 1; [void]$reasons.Add('Tarefa marcada como oculta') }
    if ($score -ge 2) {
      $full = ($exe + ' ' + $argsTxt).Trim()
      if ($full.Length -gt 500) { $full = $full.Substring(0, 500) + '...' }
      [void]$taskList.Add([ordered]@{
        name = [string]$t.TaskName; taskPath = [string]$t.TaskPath; path = $exe; cmd = $full
        author = [string]$t.Author; score = $score; level = (Get-Level $score); reasons = @($reasons); signer = $risk.signer
      })
    }
  }
}

$startList = New-Object System.Collections.ArrayList
foreach ($s in @(Get-CimInstance Win32_StartupCommand -ErrorAction SilentlyContinue)) {
  $cmd = [string]$s.Command
  $exe = Resolve-Exe (Get-ExeFromCommand $cmd)
  $risk = Measure-Risk $exe $cmd
  [void]$startList.Add([ordered]@{
    name = [string]$s.Name; cmd = $cmd; path = $exe; location = [string]$s.Location; user = [string]$s.User
    score = $risk.score; level = (Get-Level $risk.score); reasons = @($risk.reasons); signer = $risk.signer
  })
}

$result = [ordered]@{
  processes = @($procList | Sort-Object { $_.score } -Descending)
  tasks = @($taskList | Sort-Object { $_.score } -Descending)
  startup = @($startList | Sort-Object { $_.score } -Descending)
  totalProcesses = $procs.Count
  totalTasks = $taskTotal
  scannedAt = (Get-Date).ToString('o')
}
`;
}

function disableTask(taskPath, taskName) {
  return String.raw`
$err = $null
try { Disable-ScheduledTask -TaskPath ${psq(taskPath)} -TaskName ${psq(taskName)} -ErrorAction Stop | Out-Null } catch { $err = $_.Exception.Message }
$result = [ordered]@{ error = $err }
`;
}

/* ------------------------------------------------------------------ */
/* Desempenho                                                          */
/* ------------------------------------------------------------------ */

const PERF_DETAILS = String.raw`
$cores = [Environment]::ProcessorCount
$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
  [ordered]@{ name = [string]$_.DeviceID; label = [string]$_.VolumeName; size = [double]$_.Size; free = [double]$_.FreeSpace; fs = [string]$_.FileSystem }
})
$phys = @()
try {
  $phys = @(Get-PhysicalDisk -ErrorAction Stop | ForEach-Object {
    [ordered]@{ name = [string]$_.FriendlyName; media = [string]$_.MediaType; health = [string]$_.HealthStatus; size = [double]$_.Size; bus = [string]$_.BusType }
  })
} catch {}
$pp = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' })
function Convert-P($x) {
  [ordered]@{ name = ([string]$x.Name -replace '#\d+$', ''); pid = [int]$x.IDProcess; cpu = [math]::Round([double]$x.PercentProcessorTime / $cores, 1); mem = [double]$x.WorkingSetPrivate }
}
$topCpu = @($pp | Sort-Object { [double]$_.PercentProcessorTime } -Descending | Select-Object -First 8 | ForEach-Object { Convert-P $_ })
$topMem = @($pp | Sort-Object { [double]$_.WorkingSetPrivate } -Descending | Select-Object -First 8 | ForEach-Object { Convert-P $_ })
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.Name })
$result = [ordered]@{
  os = [string]$os.Caption; build = [string]$os.BuildNumber; version = [string]$os.Version
  lastBoot = $(if ($os.LastBootUpTime) { $os.LastBootUpTime.ToString('o') } else { $null })
  cpu = ([string]$cpu.Name).Trim(); cores = [int]$cpu.NumberOfCores; threads = [int]$cpu.NumberOfLogicalProcessors; maxClock = [int]$cpu.MaxClockSpeed
  ram = [double]$cs.TotalPhysicalMemory
  model = ([string]$cs.Manufacturer + ' ' + [string]$cs.Model).Trim()
  gpus = $gpus; disks = $disks; physical = $phys
  topCpu = $topCpu; topMem = $topMem; processCount = $pp.Count
}
`;

/* ------------------------------------------------------------------ */
/* Otimização                                                          */
/* ------------------------------------------------------------------ */

const CLEAN_TARGETS = String.raw`
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value

function Get-DirSize([string]$p) {
  if (-not (Test-Path -LiteralPath $p)) { return 0 }
  $sum = (Get-ChildItem -LiteralPath $p -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
  if ($sum) { return [double]$sum } else { return 0 }
}
function Get-BrowserCaches {
  $roots = @(
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'),
    (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data'),
    (Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\User Data')
  )
  $out = @()
  foreach ($r in $roots) {
    if (-not (Test-Path -LiteralPath $r)) { continue }
    foreach ($prof in @(Get-ChildItem -LiteralPath $r -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'Default' -or $_.Name -like 'Profile *' })) {
      $out += (Join-Path $prof.FullName 'Cache')
      $out += (Join-Path $prof.FullName 'Code Cache')
      $out += (Join-Path $prof.FullName 'GPUCache')
    }
  }
  return $out
}
function Get-RecyclePaths {
  @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" -ErrorAction SilentlyContinue | ForEach-Object { $_.DeviceID + '\$Recycle.Bin\' + $sid })
}
$targets = [ordered]@{
  userTemp   = @{ label = 'Arquivos temporários do usuário'; paths = @($env:TEMP); admin = $false }
  winTemp    = @{ label = 'Arquivos temporários do Windows'; paths = @((Join-Path $env:windir 'Temp')); admin = $true }
  crashDumps = @{ label = 'Despejos de falhas (crash dumps)'; paths = @((Join-Path $env:LOCALAPPDATA 'CrashDumps')); admin = $false }
  wer        = @{ label = 'Relatórios de erro do Windows'; paths = @((Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\WER\ReportArchive'), (Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\WER\ReportQueue'), (Join-Path $env:ProgramData 'Microsoft\Windows\WER\ReportArchive'), (Join-Path $env:ProgramData 'Microsoft\Windows\WER\ReportQueue')); admin = $false }
  browser    = @{ label = 'Cache dos navegadores (Chrome, Edge, Brave)'; paths = @(Get-BrowserCaches); admin = $false }
  wuCache    = @{ label = 'Cache de downloads do Windows Update'; paths = @((Join-Path $env:windir 'SoftwareDistribution\Download')); admin = $true }
  recycle    = @{ label = 'Lixeira'; paths = @(Get-RecyclePaths); admin = $false }
}
`;

const OPT_ANALYZE = CLEAN_TARGETS + String.raw`
$items = @(foreach ($k in $targets.Keys) {
  $t = $targets[$k]
  $size = 0
  foreach ($p in $t.paths) { $size += Get-DirSize $p }
  [ordered]@{ id = $k; label = $t.label; size = $size; admin = $t.admin }
})
$plans = @(foreach ($l in @(powercfg /list)) {
  $m = [regex]::Match([string]$l, '([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})\s+\((.+?)\)\s*(\*)?')
  if ($m.Success) { [ordered]@{ guid = $m.Groups[1].Value; name = $m.Groups[2].Value; active = $m.Groups[3].Success } }
})
$startupCount = @(Get-CimInstance Win32_StartupCommand -ErrorAction SilentlyContinue).Count
$result = [ordered]@{ items = $items; plans = $plans; startupCount = $startupCount; isAdmin = $isAdmin; systemDrive = $env:SystemDrive }
`;

const CLEAN_IDS = ['userTemp', 'winTemp', 'crashDumps', 'wer', 'browser', 'wuCache', 'recycle'];

function optClean(ids, flushDns) {
  const safe = ids.filter((i) => CLEAN_IDS.includes(i));
  const list = safe.map((i) => `'${i}'`).join(',');
  return CLEAN_TARGETS + String.raw`
$ids = @(${list})
$report = New-Object System.Collections.ArrayList
foreach ($id in $ids) {
  $t = $targets[$id]
  if (-not $t) { continue }
  $before = 0
  foreach ($p in $t.paths) { $before += Get-DirSize $p }
  if ($id -eq 'recycle') {
    try { Clear-RecycleBin -Force -ErrorAction Stop } catch {}
  } else {
    foreach ($p in $t.paths) {
      if (Test-Path -LiteralPath $p) {
        Get-ChildItem -LiteralPath $p -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }
  $after = 0
  foreach ($p in $t.paths) { $after += Get-DirSize $p }
  [void]$report.Add([ordered]@{ id = $id; label = $t.label; freed = [math]::Max(0, $before - $after); remaining = $after })
}
$dns = $null
if (${flushDns ? '$true' : '$false'}) {
  try { Clear-DnsClientCache -ErrorAction Stop; $dns = 'ok' } catch { ipconfig /flushdns | Out-Null; $dns = 'ok' }
}
$result = [ordered]@{ items = @($report); dns = $dns }
`;
}

function setPowerPlan(guid) {
  if (!/^[0-9a-fA-F-]{36}$/.test(guid)) throw new Error('Plano de energia inválido.');
  return String.raw`
$out = powercfg /setactive ${guid} 2>&1
$result = [ordered]@{ ok = ($LASTEXITCODE -eq 0); message = [string]($out -join ' ') }
`;
}

const OPTIMIZE_DRIVE = String.raw`
$err = $null
$letter = $env:SystemDrive.TrimEnd(':')
try { Optimize-Volume -DriveLetter $letter -ErrorAction Stop } catch { $err = $_.Exception.Message }
$result = [ordered]@{ error = $err; drive = $env:SystemDrive }
`;

/* ------------------------------------------------------------------ */
/* Configurações do PC (hardware)                                      */
/* ------------------------------------------------------------------ */

const HARDWARE = String.raw`
$cs = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$bb = Get-CimInstance Win32_BaseBoard | Select-Object -First 1
$bios = Get-CimInstance Win32_BIOS | Select-Object -First 1
$encl = Get-CimInstance Win32_SystemEnclosure | Select-Object -First 1
$arrMem = Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue | Select-Object -First 1
$memTypes = @{ 20='DDR'; 21='DDR2'; 24='DDR3'; 26='DDR4'; 34='DDR5'; 35='LPDDR5' }
$mem = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue | ForEach-Object {
  $t = [int]$_.SMBIOSMemoryType
  [ordered]@{
    slot = [string]$_.DeviceLocator; capacity = [double]$_.Capacity
    speed = [int]$(if ($_.ConfiguredClockSpeed) { $_.ConfiguredClockSpeed } else { $_.Speed })
    maker = ([string]$_.Manufacturer).Trim(); part = ([string]$_.PartNumber).Trim()
    type = $(if ($memTypes.ContainsKey($t)) { $memTypes[$t] } else { '' })
  }
})
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object {
  [ordered]@{
    name = [string]$_.Name; driver = [string]$_.DriverVersion; ram = [double]$_.AdapterRAM
    res = $(if ($_.CurrentHorizontalResolution) { [string]$_.CurrentHorizontalResolution + ' x ' + [string]$_.CurrentVerticalResolution } else { '' })
    refresh = [int]$_.CurrentRefreshRate
  }
})
$disks = @()
try {
  $disks = @(Get-PhysicalDisk -ErrorAction Stop | ForEach-Object {
    [ordered]@{ name = [string]$_.FriendlyName; media = [string]$_.MediaType; bus = [string]$_.BusType; size = [double]$_.Size; health = [string]$_.HealthStatus }
  })
} catch {
  $disks = @(Get-CimInstance Win32_DiskDrive | ForEach-Object { [ordered]@{ name = [string]$_.Model; media = [string]$_.MediaType; bus = [string]$_.InterfaceType; size = [double]$_.Size; health = [string]$_.Status } })
}
$net = @(Get-CimInstance Win32_NetworkAdapter -Filter "PhysicalAdapter=True" -ErrorAction SilentlyContinue | ForEach-Object {
  [ordered]@{ name = [string]$_.Name; mac = [string]$_.MACAddress; speed = [double]$_.Speed; connected = [bool]$_.NetEnabled }
})
$monitors = @()
try {
  $monitors = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorID -ErrorAction Stop | ForEach-Object {
    $n = -join ($_.UserFriendlyName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ })
    $m = -join ($_.ManufacturerName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ })
    [ordered]@{ name = $(if ($n) { $n } else { 'Monitor integrado' }); maker = $m; year = [int]$_.YearOfManufacture }
  })
} catch {}
$sound = @(Get-CimInstance Win32_SoundDevice -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.Name })
$battery = $null
$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
if ($b) {
  $battery = [ordered]@{ name = [string]$b.Name; charge = [int]$b.EstimatedChargeRemaining; status = [int]$b.BatteryStatus; design = 0; full = 0 }
  try {
    $st = Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData -ErrorAction Stop | Select-Object -First 1
    $fc = Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity -ErrorAction Stop | Select-Object -First 1
    $battery.design = [double]$st.DesignedCapacity; $battery.full = [double]$fc.FullChargedCapacity
  } catch {}
}
$chassis = @{ 3='Desktop'; 4='Desktop'; 6='Mini Torre'; 7='Torre'; 8='Portátil'; 9='Notebook'; 10='Notebook'; 13='All-in-One'; 14='Notebook'; 30='Tablet'; 31='Conversível'; 32='Destacável'; 35='Mini PC' }
$ch = [int](@($encl.ChassisTypes)[0])
$result = [ordered]@{
  manufacturer = [string]$cs.Manufacturer; model = [string]$cs.Model; serial = [string]$bios.SerialNumber
  type = $(if ($chassis.ContainsKey($ch)) { $chassis[$ch] } else { 'Computador' })
  cpu = [ordered]@{ name = ([string]$cpu.Name).Trim(); maker = [string]$cpu.Manufacturer; cores = [int]$cpu.NumberOfCores; threads = [int]$cpu.NumberOfLogicalProcessors; maxClock = [int]$cpu.MaxClockSpeed; socket = [string]$cpu.SocketDesignation; l2 = [int]$cpu.L2CacheSize; l3 = [int]$cpu.L3CacheSize; virt = [bool]$cpu.VirtualizationFirmwareEnabled }
  board = [ordered]@{ maker = [string]$bb.Manufacturer; product = [string]$bb.Product }
  bios = [ordered]@{ maker = [string]$bios.Manufacturer; version = [string]$bios.SMBIOSBIOSVersion; date = $(if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { $null }) }
  ramTotal = [double]$cs.TotalPhysicalMemory
  ramSlots = [int]$arrMem.MemoryDevices
  ramMax = [double]$arrMem.MaxCapacityEx * 1024
  memory = $mem; gpus = $gpus; disks = $disks; network = $net; monitors = $monitors; sound = $sound; battery = $battery
}
`;

/* ------------------------------------------------------------------ */
/* Windows                                                             */
/* ------------------------------------------------------------------ */

const WINDOWS_INFO = String.raw`
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$lic = $null
try {
  $l = Get-CimInstance SoftwareLicensingProduct -Filter "PartialProductKey IS NOT NULL AND ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f'" -ErrorAction Stop | Select-Object -First 1
  if ($l) { $lic = [ordered]@{ status = [int]$l.LicenseStatus; channel = [string]$l.ProductKeyChannel; partialKey = [string]$l.PartialProductKey; name = [string]$l.Name } }
} catch {}
$secureBoot = $null
try { $secureBoot = [bool]((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' -ErrorAction Stop).UEFISecureBootEnabled) } catch {}
$fw = $null
try { $fw = [int](Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control' -ErrorAction Stop).PEFirmwareType } catch {}
$tpm = $null
try { $t = Get-CimInstance -Namespace root/cimv2/security/microsofttpm -ClassName Win32_Tpm -ErrorAction Stop; if ($t) { $tpm = [ordered]@{ present = $true; enabled = [bool]$t.IsEnabled_InitialValue; version = ([string]$t.SpecVersion -split ',')[0] } } } catch {}
$hotfixes = @(Get-HotFix -ErrorAction SilentlyContinue | Sort-Object { $_.InstalledOn } -Descending | Select-Object -First 10 | ForEach-Object {
  [ordered]@{ id = [string]$_.HotFixID; desc = [string]$_.Description; date = $(if ($_.InstalledOn) { $_.InstalledOn.ToString('yyyy-MM-dd') } else { $null }) }
})
$wuLast = $null
try {
  $s = New-Object -ComObject Microsoft.Update.Session
  $h = $s.CreateUpdateSearcher()
  $n = $h.GetTotalHistoryCount()
  if ($n -gt 0) { $e = $h.QueryHistory(0, 1) | Select-Object -First 1; if ($e) { $wuLast = ([datetime]$e.Date).ToLocalTime().ToString('o') } }
} catch {}
$result = [ordered]@{
  caption = [string]$os.Caption; edition = [string]$cv.EditionID; displayVersion = [string]$cv.DisplayVersion
  build = [string]$os.BuildNumber; ubr = [int]$cv.UBR; version = [string]$os.Version; arch = [string]$os.OSArchitecture
  installDate = $(if ($os.InstallDate) { $os.InstallDate.ToString('o') } else { $null })
  lastBoot = $(if ($os.LastBootUpTime) { $os.LastBootUpTime.ToString('o') } else { $null })
  computerName = $env:COMPUTERNAME; user = $env:USERNAME
  workgroup = $(if ($cs.PartOfDomain) { 'Domínio: ' + [string]$cs.Domain } else { 'Grupo de trabalho: ' + [string]$cs.Workgroup })
  owner = [string]$os.RegisteredUser
  language = (Get-Culture).DisplayName; uiLanguage = (Get-UICulture).DisplayName
  timezone = (Get-TimeZone).DisplayName
  windowsDir = [string]$os.WindowsDirectory; systemDrive = [string]$os.SystemDrive
  license = $lic; secureBoot = $secureBoot; firmware = $fw; tpm = $tpm
  hotfixes = $hotfixes; lastUpdate = $wuLast
}
`;

/* ------------------------------------------------------------------ */
/* Atualizações do Windows (Windows Update Agent / servidores Microsoft) */
/* ------------------------------------------------------------------ */

const WU_SEARCH = String.raw`
$list = @()
$err = $null
$reboot = $false
try {
  $sysInfo = New-Object -ComObject Microsoft.Update.SystemInfo
  $reboot = [bool]$sysInfo.RebootRequired
} catch {}
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $session.ClientApplicationID = 'Clear All'
  $searcher = $session.CreateUpdateSearcher()
  $searcher.Online = $true
  $res = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
  $list = @(foreach ($u in $res.Updates) {
    $cats = @($u.Categories | ForEach-Object { [string]$_.Name })
    $isSec = [bool](($cats -join ' ') -match '(?i)security|critical|seguran|cr[ií]tic|definition|defini') -or [bool]$u.MsrcSeverity
    [ordered]@{
      id = [string]$u.Identity.UpdateID
      title = [string]$u.Title
      kb = @($u.KBArticleIDs | ForEach-Object { 'KB' + $_ })
      categories = $cats
      severity = [string]$u.MsrcSeverity
      security = $isSec
      size = [double]$u.MaxDownloadSize
      downloaded = [bool]$u.IsDownloaded
      reboot = [int]$u.InstallationBehavior.RebootBehavior
      date = $(if ($u.LastDeploymentChangeTime) { ([datetime]$u.LastDeploymentChangeTime).ToString('yyyy-MM-dd') } else { $null })
    }
  })
} catch { $err = $_.Exception.Message }
$result = [ordered]@{ updates = $list; error = $err; rebootPending = $reboot; checkedAt = (Get-Date).ToString('o') }
`;

function wuInstall(ids, kind = 'Software') {
  if (!['Software', 'Driver'].includes(kind)) throw new Error('Tipo inválido.');
  const safe = ids.filter((i) => /^[0-9a-fA-F-]{36}$/.test(i));
  if (!safe.length) throw new Error('Nenhuma atualização válida selecionada.');
  const list = safe.map((i) => `'${i}'`).join(',');
  return String.raw`
$ids = @(${list})
$err = $null
$items = @()
$reboot = $false
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $session.ClientApplicationID = 'Clear All'
  $searcher = $session.CreateUpdateSearcher()
  $res = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='${kind}'")
  $coll = New-Object -ComObject Microsoft.Update.UpdateColl
  foreach ($u in $res.Updates) {
    if ($ids -contains [string]$u.Identity.UpdateID) {
      if (-not $u.EulaAccepted) { $u.AcceptEula() }
      [void]$coll.Add($u)
    }
  }
  if ($coll.Count -eq 0) { throw 'As atualizações selecionadas não estão mais disponíveis (talvez já tenham sido instaladas).' }
  $dl = $session.CreateUpdateDownloader()
  $dl.Updates = $coll
  [void]$dl.Download()
  $inst = $session.CreateUpdateInstaller()
  $inst.Updates = $coll
  $ir = $inst.Install()
  $reboot = [bool]$ir.RebootRequired
  $items = @(for ($i = 0; $i -lt $coll.Count; $i++) {
    $r = $ir.GetUpdateResult($i)
    [ordered]@{ title = [string]$coll.Item($i).Title; code = [int]$r.ResultCode; hresult = ('0x{0:X8}' -f $r.HResult) }
  })
} catch {
  $err = $_.Exception.Message
  if ($err -match '0x80240044|0x80070005|E_ACCESSDENIED|acesso negado|access is denied') { $err = 'Sem permissão: é preciso executar o Clear All como administrador para instalar atualizações.' }
}
$result = [ordered]@{ error = $err; items = $items; rebootRequired = $reboot }
`;
}

const RESTART_PC = String.raw`
shutdown.exe /r /t 60 /c "Clear All: reiniciando para concluir as atualizações do Windows."
$result = [ordered]@{ ok = ($LASTEXITCODE -eq 0) }
`;

module.exports = {
  WU_SEARCH,
  wuInstall,
  RESTART_PC,
  HARDWARE,
  WINDOWS_INFO,
  AV_STATUS,
  avScan,
  AV_UPDATE,
  AV_REMOVE,
  DRIVERS,
  DRIVER_UPDATES,
  suspicious,
  disableTask,
  PERF_DETAILS,
  OPT_ANALYZE,
  CLEAN_IDS,
  optClean,
  setPowerPlan,
  OPTIMIZE_DRIVE,
};
