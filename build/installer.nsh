; Custom NSIS steps for Claude Usage Tracker (machine-wide install, needs admin once).
;
; Install:   registers the "Claude Usage Tracker" scheduled task for ALL users
;            (at sign-in, when a network connects, every 2 minutes). Standard
;            Windows users cannot disable or delete it.
; Uninstall: removes the task first (so it cannot restart the app), then closes
;            every running copy, then removes the files.

!macro customCheckAppRunning
  DetailPrint "Stopping Claude Usage Tracker…"
  nsExec::Exec '"$SYSDIR\schtasks.exe" /Delete /TN "Claude Usage Tracker" /F'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 1500
!macroend

!macro customInstall
  DetailPrint "Registering always-on watchdog…"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\watchdog.ps1" -Action install -AllUsers -Exe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  ${if} $0 != 0
    ; not elevated for some reason: fall back to a task for the installing user
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\watchdog.ps1" -Action install -Exe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
    Pop $0
  ${endIf}
!macroend

!macro customUnInstall
  nsExec::Exec '"$SYSDIR\schtasks.exe" /Delete /TN "Claude Usage Tracker" /F'
  Pop $0
  ; current user's auto-start entry (other users' entries point to a missing file and are ignored by Windows)
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.claude-usage-tracker.app"
!macroend
