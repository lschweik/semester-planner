# Registers a Windows Scheduled Task that checks for upcoming work every 15
# minutes and fires a toast. Runs only while you are logged in, no admin rights
# needed, and does not open a window.
#
#   Install:    powershell -ExecutionPolicy Bypass -File tools\install-reminders.ps1
#   Remove:     powershell -ExecutionPolicy Bypass -File tools\install-reminders.ps1 -Remove

param([switch]$Remove)

$TaskName = 'SemesterPlannerReminders'
$ProjectDir = Split-Path -Parent $PSScriptRoot

if ($Remove) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task '$TaskName'."
  } else {
    Write-Host "No scheduled task named '$TaskName'."
  }
  return
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Error 'node not found on PATH.'; return }

$action = New-ScheduledTaskAction -Execute $node -Argument 'reminders.mjs' -WorkingDirectory $ProjectDir

# Repeat every 15 minutes, all day, starting at the next quarter hour.
$start = (Get-Date).AddMinutes(15 - ((Get-Date).Minute % 15)).Date.AddHours((Get-Date).Hour)
$trigger = New-ScheduledTaskTrigger -Once -At $start -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 3650)

$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Semester planner: toast reminders for upcoming study blocks, commitments, and deadlines.' -Force | Out-Null

Write-Host "Installed '$TaskName' — checks every 15 minutes while you are logged in."
Write-Host "Test it now with:  node reminders.mjs"
Write-Host "Remove it with:    powershell -ExecutionPolicy Bypass -File tools\install-reminders.ps1 -Remove"
