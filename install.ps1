# Universal Installer & Linker for z-plugin Monorepo (Antigravity default, optional ZCode & Extensions)
[CmdletBinding()]
param(
    [string]$Plugin = "all",
    [string]$Preset = "",
    [ValidateSet("antigravity", "zcode", "all")]
    [string]$Target = "antigravity",
    [switch]$IncludeExtensions,
    [switch]$Uninstall,
    [switch]$CleanLegacy,
    [switch]$Development
)

$repoRoot = $PSScriptRoot
$pluginsDir = Join-Path $repoRoot "plugins"
$failedSteps = [System.Collections.Generic.List[string]]::new()
$warnings = [System.Collections.Generic.List[string]]::new()

function Write-Utf8NoBom([string]$FilePath, [string]$Content) {
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($FilePath, $Content, $utf8NoBom)
}

function Copy-FilteredTree([string]$Source, [string]$Destination, [string[]]$ExcludeFiles, [string[]]$ExcludeDirs) {
    if (-not (Test-Path $Destination)) {
        New-Item -Path $Destination -ItemType Directory -Force -ErrorAction Stop | Out-Null
    }
    foreach ($entry in (Get-ChildItem -Path $Source -Force)) {
        if ($entry.PSIsContainer) {
            if ($ExcludeDirs -contains $entry.Name) { continue }
            Copy-FilteredTree -Source $entry.FullName -Destination (Join-Path $Destination $entry.Name) -ExcludeFiles $ExcludeFiles -ExcludeDirs $ExcludeDirs
        } else {
            $skip = $false
            foreach ($pat in $ExcludeFiles) {
                if ($entry.Name -like $pat) { $skip = $true; break }
            }
            if (-not $skip) {
                Copy-Item -Path $entry.FullName -Destination (Join-Path $Destination $entry.Name) -Force -ErrorAction Stop
            }
        }
    }
}

function Sync-DirectorySafe([string]$Source, [string]$Destination, [string[]]$ExcludeFiles, [string[]]$ExcludeDirs) {
    try {
        if (-not (Test-Path $Destination)) {
            New-Item -Path $Destination -ItemType Directory -Force -ErrorAction Stop | Out-Null
        }
        $rcArgs = @($Source, $Destination, "/MIR")
        if ($ExcludeFiles -and $ExcludeFiles.Count -gt 0) {
            $rcArgs += "/XF"
            $rcArgs += $ExcludeFiles
        }
        if ($ExcludeDirs -and $ExcludeDirs.Count -gt 0) {
            $rcArgs += "/XD"
            $rcArgs += $ExcludeDirs
        }
        $rcArgs += @("/NP", "/NFL", "/NDL", "/NJH", "/NJS")
        & robocopy @rcArgs | Out-Null
        $rc = $LASTEXITCODE
        if ($rc -lt 8) {
            return $true
        }
        Write-Warning "robocopy exited with code $rc syncing '$Source' -> '$Destination'. Falling back to PowerShell copy."
    } catch {
        Write-Warning "robocopy invocation failed for '$Source' -> '$Destination': $_. Falling back to PowerShell copy."
    }

    try {
        Copy-FilteredTree -Source $Source -Destination $Destination -ExcludeFiles $ExcludeFiles -ExcludeDirs $ExcludeDirs
        return $true
    } catch {
        Write-Warning "Fallback copy failed for '$Source' -> '$Destination': $_"
        return $false
    }
}

function Convert-ZCodeSubagents([string]$TargetPluginDir) {
    if (-not (Test-Path $TargetPluginDir)) { return }
    $dirItem = Get-Item $TargetPluginDir -Force
    if ($dirItem.Attributes -match "ReparsePoint") { return }
    $agentsDir = Join-Path $TargetPluginDir "agents"
    if (-not (Test-Path $agentsDir)) { return }
    foreach ($agentFile in (Get-ChildItem -Path $agentsDir -Filter "*.md")) {
        $rawAgent = Get-Content $agentFile.FullName -Raw
        $zcodeAgent = $rawAgent -replace "(?m)^subagent:\s*\S+\r?\n", "" -replace "(?m)^mainAgent:\s*\S+\r?\n", "" -replace "(?m)^tools:\s*\[read_file,\s*run_command,\s*manage_task\]", "tools: [Read, Bash]"
        if ($zcodeAgent -ne $rawAgent) {
            Write-Utf8NoBom -FilePath $agentFile.FullName -Content $zcodeAgent
        }
    }
}

function Convert-AntigravityMcpConfig([string]$TargetPluginDir, [string]$PluginName) {
    if (-not (Test-Path $TargetPluginDir)) { return }
    $dirItem = Get-Item $TargetPluginDir -Force
    if ($dirItem.Attributes -match "ReparsePoint") { return }
    $mcpConfigPath = Join-Path $TargetPluginDir "mcp_config.json"
    if (-not (Test-Path $mcpConfigPath)) { return }
    $resolvedScript = (Join-Path $TargetPluginDir "scripts\mcp-server.mjs") -replace '\\', '/'
    $rawMcp = Get-Content $mcpConfigPath -Raw
    $updatedMcp = $rawMcp.Replace('${CLAUDE_PLUGIN_ROOT}/scripts/mcp-server.mjs', $resolvedScript).Replace('./scripts/mcp-server.mjs', $resolvedScript)
    if ($updatedMcp -ne $rawMcp) {
        Write-Utf8NoBom -FilePath $mcpConfigPath -Content $updatedMcp
    }
}

$availablePlugins = Get-ChildItem -Path $pluginsDir -Directory | Select-Object -ExpandProperty Name

$presetMap = @{
    core    = @("z-token", "z-brain")
    quality = @("z-token", "z-brain", "z-mind", "z-gate", "z-probe", "z-skill")
    ui      = @("z-token", "z-brain", "z-craft")
    desktop = @("z-vision")
    crew    = @("z-token", "z-brain", "z-crew", "z-skill")
    full    = $availablePlugins
    all     = $availablePlugins
}

$selectedSet = [System.Collections.Generic.List[string]]::new()

if (-not [string]::IsNullOrWhiteSpace($Preset)) {
    $presetKey = $Preset.Trim().ToLowerInvariant()
    if (-not $presetMap.ContainsKey($presetKey)) {
        Write-Error "Preset '$Preset' not found. Available presets: $($presetMap.Keys -join ', ')"
        exit 1
    }
    foreach ($p in $presetMap[$presetKey]) {
        if (($availablePlugins -contains $p) -and -not ($selectedSet -contains $p)) {
            $selectedSet.Add($p)
        }
    }
}

if (-not [string]::IsNullOrWhiteSpace($Plugin) -and $Plugin.Trim().ToLowerInvariant() -ne "all") {
    foreach ($rawItem in ($Plugin -split ",")) {
        $item = $rawItem.Trim().ToLowerInvariant()
        if ([string]::IsNullOrWhiteSpace($item)) { continue }
        if ($availablePlugins -notcontains $item) {
            $prefixed = if ($item.StartsWith("z-")) { $item } else { "z-$item" }
            if ($availablePlugins -contains $prefixed) {
                $item = $prefixed
            } else {
                Write-Error "Plugin '$rawItem' not found. Available plugins: $($availablePlugins -join ', ')"
                exit 1
            }
        }
        if (-not ($selectedSet -contains $item)) {
            $selectedSet.Add($item)
        }
    }
}

$pluginsToProcess = if ($selectedSet.Count -gt 0) {
    $selectedSet.ToArray()
} else {
    $availablePlugins
}
$includeAntigravity = ($Target -eq "antigravity" -or $Target -eq "all")
$includeZCode = ($Target -eq "zcode" -or $Target -eq "all")

$ideRoots = @()
if ($includeAntigravity) {
    $ideRoots += @{ Name = "Antigravity"; Path = (Join-Path $env:USERPROFILE ".gemini\config\plugins") }
}
if ($includeZCode) {
    $ideRoots += @{ Name = "ZCode"; Path = (Join-Path $env:USERPROFILE ".zcode\plugins") }
}

# 1. Clean legacy junctions during install/clean
$legacyNames = @("zero-token", "token-diet")
foreach ($ide in $ideRoots) {
    foreach ($leg in $legacyNames) {
        $legPath = Join-Path $ide.Path $leg
        if (Test-Path $legPath) {
            Write-Host "Cleaning legacy plugin link at $($ide.Name): $legPath" -ForegroundColor DarkGray
            try {
                $item = Get-Item $legPath -Force
                if ($item.Attributes -match "ReparsePoint") {
                    [System.IO.Directory]::Delete($legPath)
                } else {
                    Remove-Item -Path $legPath -Recurse -Force
                }
            } catch {}
        }
    }
}

# 2. Process plugins
foreach ($pName in $pluginsToProcess) {
    $src = Join-Path $pluginsDir $pName

    Write-Host "`n=== Processing plugin: $pName ===" -ForegroundColor Cyan

    foreach ($ide in $ideRoots) {
        $targetDir = Join-Path $ide.Path $pName

        if ($Uninstall) {
            if (Test-Path $targetDir) {
                Write-Host "[$($ide.Name)] Removing: $targetDir" -ForegroundColor Yellow
                try {
                    $item = Get-Item $targetDir -Force
                    if ($item.Attributes -match "ReparsePoint") {
                        [System.IO.Directory]::Delete($targetDir)
                    } else {
                        Remove-Item -Path $targetDir -Recurse -Force -ErrorAction Stop
                    }
                } catch {
                    $failedSteps.Add("Remove $($ide.Name) plugin '$pName': $_")
                }
            }
            continue
        }

        if (-not (Test-Path $ide.Path)) {
            New-Item -Path $ide.Path -ItemType Directory -Force | Out-Null
        }

        if (Test-Path $targetDir) {
            $item = Get-Item $targetDir -Force
            if ($item.Attributes -match "ReparsePoint") {
                Write-Host "[$($ide.Name)] Removing legacy junction for $targetDir..." -ForegroundColor Yellow
                [System.IO.Directory]::Delete($targetDir)
            }
        }

        if ($Development) {
            $linked = $false
            try {
                if (Test-Path $targetDir) {
                    $item = Get-Item $targetDir -Force
                    if ($item.Attributes -match "ReparsePoint") {
                        [System.IO.Directory]::Delete($targetDir)
                    } else {
                        $localData = Join-Path $targetDir "data"
                        $hasData = (Test-Path $localData) -and (Get-ChildItem -Path $localData -Filter "*.sqlite*" -ErrorAction SilentlyContinue)
                        if (-not $hasData) {
                            Remove-Item -Path $targetDir -Recurse -Force -ErrorAction Stop
                        }
                    }
                }
                New-Item -ItemType SymbolicLink -Path $targetDir -Target $src -Force -ErrorAction Stop | Out-Null
                Write-Host "[$($ide.Name)] Linked development symlink: $targetDir -> $src" -ForegroundColor Green
                $linked = $true
            } catch {
                try {
                    New-Item -ItemType Junction -Path $targetDir -Target $src -Force -ErrorAction Stop | Out-Null
                    Write-Host "[$($ide.Name)] Linked development junction: $targetDir -> $src" -ForegroundColor Green
                    $linked = $true
                } catch {
                    Write-Warning "Could not link development symlink/junction: $_. Falling back to copy sync."
                }
            }
            if ($linked) { continue }
        }

        $synced = Sync-DirectorySafe -Source $src -Destination $targetDir -ExcludeFiles @("*.sqlite*") -ExcludeDirs @(".git", "node_modules", "data")
        if (-not $synced) {
            $failedSteps.Add("Sync $($ide.Name) plugin '$pName' -> $targetDir")
            continue
        }
        Write-Host "[$($ide.Name)] Synchronized directory: $targetDir" -ForegroundColor Green

        if ($ide.Name -eq "Antigravity") { Convert-AntigravityMcpConfig -TargetPluginDir $targetDir -PluginName $pName }
        if ($ide.Name -eq "ZCode") { Convert-ZCodeSubagents -TargetPluginDir $targetDir }
    }
}

# 2.2 Synchronize shared z-runtime package (used by unified-hook, session-start, and orchestrator)
$runtimeSrc = Join-Path $repoRoot "packages\z-runtime"
if (Test-Path $runtimeSrc) {
    $runtimeTargets = @()
    if ($includeAntigravity) {
        $runtimeTargets += @{ Name = "Antigravity"; Path = (Join-Path $env:USERPROFILE ".gemini\config\packages\z-runtime") }
    }
    if ($includeZCode) {
        $runtimeTargets += @{ Name = "ZCode"; Path = (Join-Path $env:USERPROFILE ".zcode\packages\z-runtime") }
    }
    foreach ($rt in $runtimeTargets) {
        $rtTarget = $rt.Path
        if ($Uninstall) {
            if (Test-Path $rtTarget) {
                try {
                    $item = Get-Item $rtTarget -Force
                    if ($item.Attributes -match "ReparsePoint") {
                        [System.IO.Directory]::Delete($rtTarget)
                    } else {
                        Remove-Item -Path $rtTarget -Recurse -Force -ErrorAction Stop
                    }
                } catch {
                    $failedSteps.Add("Remove $($rt.Name) z-runtime: $_")
                }
            }
            continue
        }
        $rtParent = Split-Path -Parent $rtTarget
        if (-not (Test-Path $rtParent)) {
            New-Item -Path $rtParent -ItemType Directory -Force | Out-Null
        }
        if ($Development) {
            $linkedRt = $false
            try {
                if (Test-Path $rtTarget) {
                    $item = Get-Item $rtTarget -Force
                    if ($item.Attributes -match "ReparsePoint") {
                        [System.IO.Directory]::Delete($rtTarget)
                    } else {
                        Remove-Item -Path $rtTarget -Recurse -Force -ErrorAction Stop
                    }
                }
                New-Item -ItemType Junction -Path $rtTarget -Target $runtimeSrc -Force -ErrorAction Stop | Out-Null
                Write-Host "[$($rt.Name)] Linked development z-runtime junction: $rtTarget -> $runtimeSrc" -ForegroundColor Green
                $linkedRt = $true
            } catch {
                Write-Warning "Could not link z-runtime junction: $_. Falling back to copy sync."
            }
            if ($linkedRt) { continue }
        }
        $syncedRt = Sync-DirectorySafe -Source $runtimeSrc -Destination $rtTarget -ExcludeFiles @("*.sqlite*") -ExcludeDirs @(".git", "node_modules")
        if (-not $syncedRt) {
            $failedSteps.Add("Sync $($rt.Name) z-runtime -> $rtTarget")
        } else {
            Write-Host "[$($rt.Name)] Synchronized shared z-runtime: $rtTarget" -ForegroundColor Green
        }
    }
}

# 2.5 Process optional extension DLCs (opt-in via -IncludeExtensions)
$extensionsDir = Join-Path $repoRoot "extensions"
if ($IncludeExtensions -and (Test-Path $extensionsDir)) {
    $availableExtensions = Get-ChildItem -Path $extensionsDir -Directory | Select-Object -ExpandProperty Name
    $extensionRoots = @()
    if ($includeAntigravity) {
        $extensionRoots += @{ Name = "Antigravity"; Path = (Join-Path $env:USERPROFILE ".gemini\config\extensions") }
    }
    if ($includeZCode) {
        $extensionRoots += @{ Name = "ZCode"; Path = (Join-Path $env:USERPROFILE ".zcode\extensions") }
    }

    foreach ($extName in $availableExtensions) {
        $extSrc = Join-Path $extensionsDir $extName
        Write-Host "`n=== Processing Extension DLC: $extName ===" -ForegroundColor Magenta

        foreach ($ide in $extensionRoots) {
            $extTarget = Join-Path $ide.Path $extName

            if ($Uninstall) {
                if (Test-Path $extTarget) {
                    Write-Host "[$($ide.Name)] Removing extension: $extTarget" -ForegroundColor Yellow
                    try {
                        $item = Get-Item $extTarget -Force
                        if ($item.Attributes -match "ReparsePoint") {
                            [System.IO.Directory]::Delete($extTarget)
                        } else {
                            Remove-Item -Path $extTarget -Recurse -Force -ErrorAction Stop
                        }
                    } catch {
                        $failedSteps.Add("Remove $($ide.Name) extension '$extName': $_")
                    }
                }
                continue
            }

            if (-not (Test-Path $ide.Path)) {
                New-Item -Path $ide.Path -ItemType Directory -Force | Out-Null
            }

            if ($Development) {
                $linkedExt = $false
                try {
                    if (Test-Path $extTarget) {
                        $item = Get-Item $extTarget -Force
                        if ($item.Attributes -match "ReparsePoint") {
                            [System.IO.Directory]::Delete($extTarget)
                        } else {
                            Remove-Item -Path $extTarget -Recurse -Force -ErrorAction Stop
                        }
                    }
                    New-Item -ItemType Junction -Path $extTarget -Target $extSrc -Force -ErrorAction Stop | Out-Null
                    Write-Host "[$($ide.Name)] Linked development extension junction: $extTarget -> $extSrc" -ForegroundColor Green
                    $linkedExt = $true
                } catch {
                    Write-Warning "Could not link extension junction: $_. Falling back to copy sync."
                }
                if ($linkedExt) { continue }
            }

            $syncedExt = Sync-DirectorySafe -Source $extSrc -Destination $extTarget -ExcludeFiles @() -ExcludeDirs @(".git", "node_modules")
            if (-not $syncedExt) {
                $failedSteps.Add("Sync $($ide.Name) extension '$extName' -> $extTarget")
                continue
            }
            Write-Host "[$($ide.Name)] Synchronized extension: $extTarget" -ForegroundColor Green
        }
    }
} elseif (-not $IncludeExtensions -and -not $Uninstall -and (Test-Path $extensionsDir)) {
    Write-Host "`n[Extensions] Skipped optional DLC extensions (pass -IncludeExtensions to install dlc-erp, dlc-desktop-devexpress, dlc-security)." -ForegroundColor DarkGray
}

# 3. Synchronize Antigravity config.json (UTF-8 without BOM) & clean duplicate global mcp_config entries
if ($includeAntigravity) {
    $antigravityConfigPath = Join-Path $env:USERPROFILE ".gemini\config\config.json"
    if (Test-Path $antigravityConfigPath) {
        try {
            $cfg = Get-Content $antigravityConfigPath -Raw | ConvertFrom-Json
            if (-not $cfg.plugins) { $cfg | Add-Member -MemberType NoteProperty -Name "plugins" -Value ([PSCustomObject]@{}) }
            foreach ($p in $pluginsToProcess) {
                if (-not $cfg.plugins.$p) {
                    $cfg.plugins | Add-Member -MemberType NoteProperty -Name $p -Value ([PSCustomObject]@{ enabled = (-not $Uninstall) }) -Force
                } else {
                    $cfg.plugins.$p.enabled = (-not $Uninstall)
                }
            }
            Write-Utf8NoBom -FilePath $antigravityConfigPath -Content (($cfg | ConvertTo-Json -Depth 10) + "`n")
            Write-Host "[Antigravity] Synchronized enabled plugins in config.json (UTF-8 without BOM)" -ForegroundColor Green
        } catch {
            $failedSteps.Add("Update Antigravity config.json: $_")
            Write-Warning "Could not update config.json: $_"
        }
    }

    $mcpConfigPaths = @(
        (Join-Path $env:USERPROFILE ".gemini\config\mcp_config.json"),
        (Join-Path $env:USERPROFILE ".gemini\antigravity\mcp_config.json")
    )
    foreach ($mcpPath in $mcpConfigPaths) {
        if (Test-Path $mcpPath) {
            try {
                $mcp = Get-Content $mcpPath -Raw | ConvertFrom-Json
                if ($mcp.mcpServers) {
                    $changed = $false
                    foreach ($p in $pluginsToProcess) {
                        if ($mcp.mcpServers.PSObject.Properties.Name -contains $p) {
                            $mcp.mcpServers.PSObject.Properties.Remove($p)
                            $changed = $true
                        }
                    }
                    if ($changed) {
                        Write-Utf8NoBom -FilePath $mcpPath -Content (($mcp | ConvertTo-Json -Depth 10) + "`n")
                        Write-Host "[Antigravity] Deduplicated plugin MCP servers from global config: $mcpPath" -ForegroundColor Green
                    }
                }
            } catch {
                Write-Warning "Could not clean ${mcpPath}: $_"
            }
        }
    }

    $antigravityMcpCache = Join-Path $env:USERPROFILE ".gemini\antigravity\mcp"
    if (Test-Path $antigravityMcpCache) {
        foreach ($stale in @("token-diet", "token-diet_token-diet", "zero-token")) {
            $staleDir = Join-Path $antigravityMcpCache $stale
            if (Test-Path $staleDir) {
                Remove-Item -Path $staleDir -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

# 4. Synchronize ZCode CLI config (only when -Target zcode or -Target all)
if ($includeZCode) {
    $zcodeConfigPath = Join-Path $env:USERPROFILE ".zcode\cli\config.json"
    if (Test-Path $zcodeConfigPath) {
        try {
            $zcfg = Get-Content $zcodeConfigPath -Raw | ConvertFrom-Json
            if (-not $zcfg.plugins) { $zcfg | Add-Member -MemberType NoteProperty -Name "plugins" -Value ([PSCustomObject]@{}) }
            if (-not $zcfg.plugins.enabledPlugins) { $zcfg.plugins | Add-Member -MemberType NoteProperty -Name "enabledPlugins" -Value ([PSCustomObject]@{}) }
            foreach ($p in $pluginsToProcess) {
                $zcfg.plugins.enabledPlugins | Add-Member -MemberType NoteProperty -Name $p -Value (-not $Uninstall) -Force
                $zcfg.plugins.enabledPlugins | Add-Member -MemberType NoteProperty -Name "$p@z-plugin" -Value (-not $Uninstall) -Force
            }
            Write-Utf8NoBom -FilePath $zcodeConfigPath -Content (($zcfg | ConvertTo-Json -Depth 10) + "`n")
            Write-Host "[ZCode] Synchronized enabled plugins in cli/config.json (UTF-8 without BOM)" -ForegroundColor Green
        } catch {
            $failedSteps.Add("Update ZCode cli/config.json: $_")
            Write-Warning "Could not update ZCode config.json: $_"
        }
    }
}

if ($Uninstall) {
    if ($failedSteps.Count -gt 0) {
        Write-Error ("Unlink completed with errors:`n - " + ($failedSteps -join "`n - "))
        exit 1
    }
    Write-Host "`nUnlink completed successfully for target '$Target'." -ForegroundColor Green
} else {
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if ($npmCmd) {
        try {
            Push-Location $repoRoot
            & npm link --silent 2>&1 | Out-Null
            $npmExit = $LASTEXITCODE
        } finally {
            if ((Get-Location).Path -eq $repoRoot) { Pop-Location }
        }
        if ($npmExit -eq 0) {
            Write-Host "[CLI] Linked global 'z-plugin' command on PATH" -ForegroundColor Green
        } else {
            $msg = "[CLI] npm link failed with exit code $npmExit; global 'z-plugin' command was not linked."
            Write-Warning $msg
            $warnings.Add($msg)
        }
    } else {
        $msg = "[CLI] npm was not found on PATH; global 'z-plugin' command was not linked."
        Write-Warning $msg
        $warnings.Add($msg)
    }

    if ($failedSteps.Count -gt 0) {
        Write-Error ("Install failed:`n - " + ($failedSteps -join "`n - "))
        exit 1
    }

    $targetLabel = ($ideRoots | ForEach-Object { $_.Name }) -join ", "
    if ($warnings.Count -gt 0) {
        Write-Host "`n[PARTIAL] Plugins synchronized for $targetLabel, with $($warnings.Count) warning(s) above." -ForegroundColor Yellow
    } else {
        Write-Host "`n[SUCCESS] z-plugin suite is synchronized and active for $targetLabel!" -ForegroundColor Green
    }
    Write-Host "Active plugins: $($pluginsToProcess -join ', ')" -ForegroundColor Cyan
}
