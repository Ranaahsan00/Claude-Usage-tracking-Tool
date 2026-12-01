# Registers / removes the "Claude Usage Tracker" scheduled task that keeps the
# tracker running: at every sign-in, whenever a network connects, and every
# 2 minutes (if the app is already running, the extra launch exits at once).
#
#   -AllUsers  machine-wide task for every user (installer, needs admin).
#              Standard users cannot disable or delete it.
#   (default)  per-user task for the current user (app fallback, no admin)
param(
  [ValidateSet('install', 'uninstall', 'status')][string]$Action = 'install',
  [string]$Exe,
  [switch]$AllUsers
)
$ErrorActionPreference = 'Stop'
$TaskName = 'Claude Usage Tracker'

function Esc([string]$s) { [Security.SecurityElement]::Escape($s) }

if ($Action -eq 'status') {
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($t) { "present $($t.State)"; exit 0 } else { 'missing'; exit 1 }
}

if ($Action -eq 'uninstall') {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  'removed'; exit 0
}

if (-not $Exe -or -not (Test-Path -LiteralPath $Exe)) { throw "Exe not found: $Exe" }

$me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
if ($AllUsers) {
  $principal = '<GroupId>S-1-5-32-545</GroupId><RunLevel>LeastPrivilege</RunLevel>'   # BUILTIN\Users
  $logonUser = ''
} else {
  $principal = "<UserId>$(Esc $me)</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel>"
  $logonUser = "<UserId>$(Esc $me)</UserId>"
}
$start = (Get-Date).AddMinutes(1).ToString('yyyy-MM-ddTHH:mm:ss')
$netQuery = Esc '<QueryList><Query Id="0" Path="Microsoft-Windows-NetworkProfile/Operational"><Select Path="Microsoft-Windows-NetworkProfile/Operational">*[System[(EventID=10000)]]</Select></Query></QueryList>'

$xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>Claude Usage Tracker</Author>
    <Description>Keeps Claude Usage Tracker running so company Claude usage is reported. Removed automatically when the app is uninstalled.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled>$logonUser</LogonTrigger>
    <EventTrigger><Enabled>true</Enabled><Subscription>$netQuery</Subscription></EventTrigger>
    <TimeTrigger>
      <Repetition><Interval>PT2M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
      <StartBoundary>$start</StartBoundary><Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author">$principal</Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>$(Esc $Exe)</Command><Arguments>--hidden --from-task</Arguments></Exec>
  </Actions>
</Task>
"@

Register-ScheduledTask -TaskName $TaskName -Xml $xml -Force | Out-Null
"installed $(if ($AllUsers) { 'all-users' } else { "user $me" })"
