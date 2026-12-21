# Kompajlira Sveska.exe i instalira program u %LOCALAPPDATA%\Programs\Sveska, sa ikonom na Desktopu i u Start meniju.
param([string]$Out = "$env:LOCALAPPDATA\Programs\Sveska", [switch]$BezPrecica)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$fw = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$wm = "$env:WINDIR\System32\WinMetadata"

# Otvoren program se prvo lepo zatvori (sam sacuva izmene), pa tek onda menja.
Get-Process Sveska -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$Out\Sveska.exe" } | ForEach-Object {
    [void]$_.CloseMainWindow()
    if (-not $_.WaitForExit(8000)) { throw 'Sveska je otvorena. Zatvori je pa pokreni ponovo.' }
}

New-Item -ItemType Directory -Force $Out | Out-Null
$refs = @("$src\host\lib\Microsoft.Web.WebView2.Core.dll", "$src\host\lib\Microsoft.Web.WebView2.WinForms.dll",
    'System.Web.Extensions.dll', 'Microsoft.VisualBasic.dll',
    "$fw\System.Runtime.dll", "$fw\System.Threading.Tasks.dll", "$fw\System.Runtime.InteropServices.WindowsRuntime.dll", "$fw\System.Runtime.WindowsRuntime.dll",
    "$wm\Windows.Data.winmd", "$wm\Windows.Foundation.winmd", "$wm\Windows.Storage.winmd", "$wm\Windows.UI.winmd") | ForEach-Object { "/r:$_" }
& "$fw\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ "/out:$Out\Sveska.exe" "/win32manifest:$src\host\app.manifest" "/win32icon:$src\host\ikona.ico" $refs "$src\host\Sveska.cs"
if ($LASTEXITCODE) { throw 'Kompajliranje nije uspelo.' }
Copy-Item "$src\host\lib\*.dll" $Out -Force
robocopy "$src\app" "$Out\app" /MIR /NJH /NJS /NDL /NFL /NP | Out-Null
$global:LASTEXITCODE = 0

if (-not $BezPrecica) {
    $sh = New-Object -ComObject WScript.Shell
    foreach ($dir in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
        $l = $sh.CreateShortcut("$dir\Sveska.lnk")
        $l.TargetPath = "$Out\Sveska.exe"
        $l.WorkingDirectory = $Out
        $l.Description = 'Digitalna sveska'
        $l.Save()
    }
}
"Gotovo: $Out\Sveska.exe"
