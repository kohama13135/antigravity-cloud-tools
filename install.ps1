#Requires -Version 5.1
<#
.SYNOPSIS
  Sync custom Python helpers and ai-kit from GitHub (kohama13135/antigravity-cloud-tools) to local Windows ~/.local/bin.
.EXAMPLE
  # One-liner from GitHub:
  irm https://raw.githubusercontent.com/kohama13135/antigravity-cloud-tools/main/install.ps1 | iex
  # Or with options:
  pwsh -File install.ps1 -Ref main -WithSkill
  pwsh -File install.ps1 -Check
#>
[CmdletBinding()]
param(
    [string]$Ref = "main",
    [string]$BinDir = (Join-Path $HOME ".local\bin"),
    [string]$LibDir = (Join-Path $HOME ".local\lib\ai-kit"),
    [string]$SkillDir = (Join-Path $HOME ".agents\skills\cloud-token-tools"),
    [switch]$WithSkill,
    [switch]$Check
)

$ErrorActionPreference = "Stop"
$Repo = "kohama13135/antigravity-cloud-tools"
$Helpers = @(
    "code-outline", "dep-peek", "docx-peek", "env-diff", "gh-assets", "git-brief", "img-peek",
    "md-toc", "mv-ref", "openapi-peek", "pdf-toc", "pptx-peek", "repo-pulse", "run-compact",
    "sql-peek", "text-probe", "time-conv", "url-codec", "web-peek", "web-search", "xlsx-peek", "zip-peek"
)
$AiKitCmds = @{
    "peek-data"   = "peek_data"
    "diff-struct" = "diff_struct"
    "fold-log"    = "fold_log"
}

if ($Check) {
    Write-Output "BIN_DIR=$BinDir"
    $inPath = ($env:PATH -split ';') -contains $BinDir
    Write-Output ("PATH_STATUS=" + $(if ($inPath) { "ok" } else { "missing" }))
    foreach ($c in ($AiKitCmds.Keys + $Helpers | Sort-Object)) {
        $cmdPath = Join-Path $BinDir "$c.cmd"
        if (Test-Path $cmdPath) {
            Write-Output ("OK`t{0,-14}`t{1}" -f $c, $cmdPath)
        } else {
            Write-Output ("MISS`t{0,-14}`t-" -f $c)
        }
    }
    exit 0
}

$null = New-Item -ItemType Directory -Force -Path $BinDir, $LibDir

# Locate local repo root or download tarball/zip from GitHub
$ScriptDir = $null
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "bin")) -and (Test-Path (Join-Path $PSScriptRoot "packages\ai-kit"))) {
    $ScriptDir = $PSScriptRoot
}

$TmpDir = $null
try {
    if (-not $ScriptDir) {
        $TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("agy-cloud-tools-" + [System.Guid]::NewGuid().ToString("N"))
        $null = New-Item -ItemType Directory -Force -Path $TmpDir
        $ZipPath = Join-Path $TmpDir "repo.zip"
        $Url = "https://github.com/$Repo/archive/$Ref.zip"
        Invoke-WebRequest -Uri $Url -OutFile $ZipPath -UseBasicParsing
        Expand-Archive -Path $ZipPath -DestinationPath $TmpDir -Force
        $Extracted = Get-ChildItem -Path $TmpDir -Directory | Select-Object -First 1
        if (-not $Extracted) { throw "Failed to extract archive from $Url" }
        $ScriptDir = $Extracted.FullName
    }

    # 1. Install bin/* Python helpers + .cmd shims
    $BinSrc = Join-Path $ScriptDir "bin"
    foreach ($name in $Helpers) {
        $src = Join-Path $BinSrc $name
        if (-not (Test-Path $src)) { continue }
        $dstPy = Join-Path $BinDir "$name.py"
        Copy-Item -Path $src -Destination $dstPy -Force
        $shim = "@echo off`r`npython `"%~dp0$name.py`" %*`r`n"
        Set-Content -Path (Join-Path $BinDir "$name.cmd") -Value $shim -Encoding Ascii -NoNewline
    }

    # 2. Install ai-kit package + .cmd shims
    $AiKitDst = Join-Path $LibDir "ai_kit"
    if (Test-Path $AiKitDst) { Remove-Item -Path $AiKitDst -Recurse -Force }
    Copy-Item -Path (Join-Path $ScriptDir "packages\ai-kit\src\ai_kit") -Destination $AiKitDst -Recurse -Force
    foreach ($entry in $AiKitCmds.GetEnumerator()) {
        $cmd = $entry.Key
        $mod = $entry.Value
        $shim = "@echo off`r`nset `"PYTHONPATH=$LibDir;%PYTHONPATH%`"`r`npython -m ai_kit.$mod %*`r`n"
        Set-Content -Path (Join-Path $BinDir "$cmd.cmd") -Value $shim -Encoding Ascii -NoNewline
    }

    # 3. Optionally install skill
    if ($WithSkill) {
        $SkillSrc = Join-Path $ScriptDir "skills\cloud-token-tools\SKILL.md"
        if (Test-Path $SkillSrc) {
            $null = New-Item -ItemType Directory -Force -Path $SkillDir
            Copy-Item -Path $SkillSrc -Destination (Join-Path $SkillDir "SKILL.md") -Force
            Write-Output "Skill installed to $(Join-Path $SkillDir 'SKILL.md')"
        }
    }

    Write-Output "antigravity-cloud-tools ($Ref) synced to $BinDir"
} finally {
    if ($TmpDir -and (Test-Path $TmpDir)) {
        Remove-Item -Path $TmpDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
