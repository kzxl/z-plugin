#Requires -Version 5.1
<#
.SYNOPSIS
    Renders WinForms/DevExpress forms to PNG for visual verification (z-craft winforms-desktop-craft.md section 6).
.DESCRIPTION
    Must run under Windows PowerShell 5.1 with -STA, because PowerShell 7 cannot host .NET Framework WinForms assemblies:
        powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File render-winform.ps1 -BinDir <bin\Debug> -TypeName <Ns.Form> -OutDir <dir>
    Use -FactoryScript for forms that need constructor arguments or interactive states. The factory script receives no
    parameters, runs after all assemblies are loaded, and returns one or more hashtables:
        @{ Name = 'error'; Form = (New-Object Ns.frmX $arg); Before = { param($form) <optional state setup> } }
.OUTPUTS
    One line per PNG: "<name>: <path> (<width>x<height>)".
#>
param(
    [Parameter(Mandatory = $true)][string]$BinDir,
    [string]$TypeName,
    [string]$FactoryScript,
    [string]$OutDir = (Get-Location).Path,
    [string]$DevExpressDir,
    [string]$Skin = 'WXI'
)

$ErrorActionPreference = 'Stop'

if (-not $TypeName -and -not $FactoryScript) { throw 'Provide -TypeName or -FactoryScript.' }
if ([Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') { throw 'Run with powershell.exe -STA.' }
if ($PSVersionTable.PSVersion.Major -ne 5) { throw 'Run under Windows PowerShell 5.1 (powershell.exe), not pwsh.' }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Get-ChildItem $BinDir -Filter *.dll | ForEach-Object {
    try { [Reflection.Assembly]::LoadFrom($_.FullName) | Out-Null } catch { }
}

if (-not $DevExpressDir) {
    $DevExpressDir = Get-ChildItem 'C:\Program Files\DevExpress *\Components\Bin\Framework' -Directory -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if ($DevExpressDir -and (Test-Path $DevExpressDir)) {
    foreach ($prefix in 'DevExpress.Data.v', 'DevExpress.Drawing.v', 'DevExpress.Utils.v', 'DevExpress.Data.Desktop.v', 'DevExpress.XtraEditors.v', 'DevExpress.XtraBars.v') {
        Get-ChildItem $DevExpressDir -Filter "$prefix*.dll" | Where-Object { $_.Name -notmatch '\.(UI|Design)\.' } | Select-Object -First 1 | ForEach-Object {
            try { [Reflection.Assembly]::LoadFrom($_.FullName) | Out-Null } catch { }
        }
    }
    $lookAndFeel = [AppDomain]::CurrentDomain.GetAssemblies() | ForEach-Object { $_.GetType('DevExpress.LookAndFeel.UserLookAndFeel') } | Where-Object { $_ } | Select-Object -First 1
    if ($lookAndFeel) { $lookAndFeel::Default.SetSkinStyle($Skin) }
}

$targets = if ($FactoryScript) {
    @(& $FactoryScript)
} else {
    @(@{ Name = ($TypeName -split '\.')[-1]; Form = (New-Object $TypeName) })
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
foreach ($target in $targets) {
    $form = $target.Form
    $form.StartPosition = 'Manual'
    $form.ShowInTaskbar = $false
    $form.Location = New-Object Drawing.Point(-4000, -4000)
    $form.Show()
    [Windows.Forms.Application]::DoEvents()
    if ($target.Before) {
        & $target.Before $form
        [Windows.Forms.Application]::DoEvents()
    }
    $bitmap = New-Object Drawing.Bitmap($form.Width, $form.Height)
    $form.DrawToBitmap($bitmap, (New-Object Drawing.Rectangle(0, 0, $form.Width, $form.Height)))
    $path = Join-Path $OutDir ("{0}.png" -f $target.Name)
    $bitmap.Save($path, [Drawing.Imaging.ImageFormat]::Png)
    "{0}: {1} ({2}x{3})" -f $target.Name, $path, $form.Width, $form.Height
    $bitmap.Dispose()
    $form.Close()
    $form.Dispose()
}
