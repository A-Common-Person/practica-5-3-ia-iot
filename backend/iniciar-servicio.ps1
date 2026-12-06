# Ejecutar en PowerShell como administrador dentro de EC2.
$ErrorActionPreference = 'Stop'
#Requires -RunAsAdministrator
$serviceName = 'VozIoT53'
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$nssm = (Get-CimInstance Win32_Service -Filter "Name='Caddy'").PathName.Trim('"')
if (!(Test-Path -LiteralPath $python) -or !(Test-Path -LiteralPath (Join-Path $PSScriptRoot '.env'))) {
    throw 'Comprueba el entorno virtual y el archivo .env de la práctica.'
}
if (!(Test-Path -LiteralPath $nssm) -or (Split-Path $nssm -Leaf) -ne 'nssm.exe') {
    throw 'Comprueba la ubicación de NSSM en esta instancia.'
}
# WinGet puede enlazar NSSM desde un perfil privado. Copiar los bytes del
# ejecutable a Program Files permite iniciarlo con la cuenta LocalService.
$serviceDir = Join-Path $env:ProgramFiles $serviceName
[void][IO.Directory]::CreateDirectory($serviceDir)
$serviceExe = Join-Path $serviceDir 'nssm.exe'
if (!(Test-Path -LiteralPath $serviceExe)) {
    [IO.File]::Copy($nssm, $serviceExe)
}
if ((Get-FileHash -LiteralPath $serviceExe).Hash -ne (Get-FileHash -LiteralPath $nssm).Hash) {
    throw 'La copia de NSSM en Program Files difiere del ejecutable utilizado por Caddy.'
}
$nssm = $serviceExe
function Invoke-Nssm {
    & $nssm @args
    if ($LASTEXITCODE -ne 0) { throw 'NSSM no pudo completar la operación.' }
}
$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if ($service) {
    $existing = ((& $nssm get $serviceName Application | Out-String) -replace '\x00','').Trim()
    if ($existing -ne $python) { throw 'El nombre del servicio ya se usa para otra aplicación.' }
} else {
    if (Get-NetTCPConnection -LocalPort 8001 -State Listen -ErrorAction SilentlyContinue) {
        throw 'El puerto 8001 está ocupado. Si es el Uvicorn manual, pulsa Ctrl+C en su ventana y repite.'
    }
    Invoke-Nssm install $serviceName $python
}
if ($service -and $service.Status -eq 'Running') { Stop-Service $serviceName }
$registered = Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
if ($registered.PathName.Trim('"') -ne $serviceExe) {
    $changed = Invoke-CimMethod -InputObject $registered -MethodName Change -Arguments @{
        PathName = '"' + $serviceExe + '"'
    }
    if ($changed.ReturnValue -ne 0) { throw "Windows rechazó el cambio de ejecutable: $($changed.ReturnValue)" }
}
Invoke-Nssm set $serviceName AppDirectory $PSScriptRoot
Invoke-Nssm set $serviceName AppParameters '-m uvicorn main:app --host 127.0.0.1 --port 8001'
Invoke-Nssm set $serviceName ObjectName 'NT AUTHORITY\LocalService'
Set-Service $serviceName -StartupType Automatic
Start-Service $serviceName
for ($i = 0; $i -lt 20; $i++) {
    try {
        $spec = Invoke-RestMethod 'http://127.0.0.1:8001/openapi.json' -TimeoutSec 2
        if ($spec.paths.PSObject.Properties.Name -contains '/voice/interpret') {
            Get-Service $serviceName
            return
        }
    } catch { }
    Start-Sleep 1
}
throw 'El servicio se instaló pero la ruta local aún no responde. Revisa VozIoT53 en el Visor de eventos.'
