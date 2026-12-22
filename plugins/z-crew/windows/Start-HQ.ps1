[CmdletBinding()]
param(
    [ValidateRange(1024, 65535)][int]$Port = 4790,
    [string]$StateDirectory = (Join-Path $env:LOCALAPPDATA 'Z-Crew HQ'),
    [switch]$NoWindow
)

$ErrorActionPreference = 'Stop'
$pluginDirectory = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $pluginDirectory 'scripts\cli.mjs'
$serverScript = Join-Path $pluginDirectory 'scripts\lib\http-server.mjs'
$statePath = [IO.Path]::GetFullPath($StateDirectory)
$dataDirectory = Join-Path $statePath 'data'
$baseUrl = "http://127.0.0.1:$Port"
$hqUrl = "$baseUrl/hq/index.html"

function Get-HqService {
    try { Invoke-RestMethod -Uri "$baseUrl/api/health" -TimeoutSec 1 }
    catch { $null }
}

try {
    if (-not $NoWindow) {
        $browserRoots = @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA) | Where-Object { $_ }
        $browsers = foreach ($relativePath in 'Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe') {
            $browserRoots | ForEach-Object { Join-Path $_ $relativePath } |
                Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
                Select-Object -First 1
        }
        if (-not $browsers) { throw 'Install Microsoft Edge or Google Chrome to open the standalone window.' }
    }

    $service = Get-HqService
    if (-not $service) {
        $node = (Get-Command node.exe -ErrorAction Stop).Source
        New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
        $previousDataDirectory = $env:ZCREW_DATA_DIR
        try {
            $env:ZCREW_DATA_DIR = $dataDirectory
            $processOptions = @{
                FilePath = $node
                ArgumentList = ('"{0}" serve --port {1}' -f $cli, $Port)
                WorkingDirectory = $pluginDirectory
                WindowStyle = 'Hidden'
                PassThru = $true
                RedirectStandardOutput = (Join-Path $statePath 'service.log')
                RedirectStandardError = (Join-Path $statePath 'service-error.log')
            }
            $serviceProcess = Start-Process @processOptions
        } finally {
            $env:ZCREW_DATA_DIR = $previousDataDirectory
        }

        for ($attempt = 0; $attempt -lt 24 -and -not $service; $attempt++) {
            $serviceProcess.Refresh()
            if ($serviceProcess.HasExited) { break }
            Start-Sleep -Milliseconds 250
            $service = Get-HqService
        }
    }
    if (-not $service) { throw "Z-Crew HQ did not start on port $Port. Check the logs in $statePath." }
    if ($service.service -ne 'z-crew' -or $service.scriptPath -ne $serverScript -or $service.dataDir -ne $dataDirectory) {
        throw "Port $Port is in use by another service or Z-Crew workspace."
    }

    if (-not $NoWindow) {
        $opened = $false
        foreach ($browser in $browsers) {
            $profile = Join-Path $statePath ([IO.Path]::GetFileNameWithoutExtension($browser) + '-profile')
            try {
                $window = Start-Process -FilePath $browser -ArgumentList ('--user-data-dir="{0}" --app={1}' -f $profile, $hqUrl) -PassThru
                if (-not $window.WaitForExit(1600) -or $window.ExitCode -eq 0) {
                    $opened = $true
                    break
                }
            } catch {
                Write-Verbose $_
            }
        }
        if (-not $opened) { throw "The desktop browser could not open HQ. The service is available at $hqUrl." }
    }
    Write-Output $hqUrl
} catch {
    Write-Error $_
    exit 1
}
