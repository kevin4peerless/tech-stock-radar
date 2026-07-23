param(
  [string]$Message,
  [switch]$NonInteractive
)

$ErrorActionPreference = "Stop"

$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $projectDir

$gitCandidates = @(
  (Get-Command git -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
  "C:\Program Files\Git\cmd\git.exe",
  "C:\Program Files\Git\bin\git.exe",
  "C:\Program Files (x86)\Git\cmd\git.exe",
  "C:\Program Files (x86)\Git\bin\git.exe",
  "C:\Users\Model\AppData\Local\Programs\Git\cmd\git.exe",
  "C:\Users\Model\AppData\Local\Programs\Git\bin\git.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique

if (-not $gitCandidates) {
  Write-Host ""
  Write-Host "未找到 git.exe。" -ForegroundColor Red
  Write-Host "请先安装 Git，或把 Git 加到 PATH 后再运行此脚本。" -ForegroundColor Yellow
  exit 1
}

$gitExe = $gitCandidates[0]

function Invoke-Git {
  param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Args
  )

  & $gitExe @Args
  if ($LASTEXITCODE -ne 0) {
    throw "Git 命令失败: git $($Args -join ' ')"
  }
}

try {
  $insideRepo = (& $gitExe rev-parse --is-inside-work-tree 2>$null).Trim()
  if ($insideRepo -ne "true") {
    throw "当前目录不是 Git 仓库：$projectDir"
  }

  $branch = (& $gitExe branch --show-current).Trim()
  if (-not $branch) {
    throw "无法识别当前分支。"
  }

  $remote = (& $gitExe remote get-url origin 2>$null).Trim()
  if (-not $remote) {
    throw "未配置 origin remote。请先把仓库连接到 GitHub。"
  }

  $status = & $gitExe status --short
  if (-not $status) {
    Write-Host ""
    Write-Host "没有可提交的改动。" -ForegroundColor Yellow
    Write-Host "当前分支: $branch"
    Write-Host "远端仓库: $remote"
    exit 0
  }

  Write-Host ""
  Write-Host "准备推送到 GitHub" -ForegroundColor Cyan
  Write-Host "仓库目录: $projectDir"
  Write-Host "远端仓库: $remote"
  Write-Host "当前分支: $branch"
  Write-Host ""
  Write-Host "本次变更：" -ForegroundColor Cyan
  $status | ForEach-Object { Write-Host "  $_" }
  Write-Host ""

  $defaultMessage = "chore: update tech-stock-radar $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
  if ($NonInteractive) {
    if ([string]::IsNullOrWhiteSpace($Message)) {
      $Message = $defaultMessage
    }
  } else {
    $Message = Read-Host "输入 commit message（直接回车使用默认值）"
    if ([string]::IsNullOrWhiteSpace($Message)) {
      $Message = $defaultMessage
    }
  }

  Invoke-Git add -A
  Invoke-Git commit -m $Message
  Invoke-Git push origin $branch

  Write-Host ""
  Write-Host "已推送到 GitHub。" -ForegroundColor Green
  Write-Host "Render 如果开启了 Auto-Deploy，会从这个 commit 自动部署。" -ForegroundColor Green
} catch {
  Write-Host ""
  Write-Host $_.Exception.Message -ForegroundColor Red
  exit 1
}
