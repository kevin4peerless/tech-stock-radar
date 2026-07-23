$ErrorActionPreference = "Stop"

$projectDir = "C:\Users\Model\Documents\Codex\2026-06-03\i-need-several-agents-to-help"
$nodeExe = "C:\Users\Model\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
$port = 4173
$logDir = Join-Path $projectDir "logs"
$outLog = Join-Path $logDir "dashboard.out.log"
$errLog = Join-Path $logDir "dashboard.err.log"

New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$existing = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($existing) {
  "Dashboard already listening on port $port" | Out-File -FilePath $outLog -Append -Encoding utf8
  exit 0
}

$psi = [System.Diagnostics.ProcessStartInfo]::new()
$psi.FileName = $nodeExe
$psi.Arguments = "server.js"
$psi.WorkingDirectory = $projectDir
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true

$process = [System.Diagnostics.Process]::new()
$process.StartInfo = $psi
$null = $process.Start()

"Dashboard started at $(Get-Date -Format s)" | Out-File -FilePath $outLog -Append -Encoding utf8
