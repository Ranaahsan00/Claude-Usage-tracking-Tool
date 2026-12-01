#!/bin/bash
# Claude Usage Tracker by Wixpa Products — full uninstall for macOS.
# Double-click in Finder (or run in Terminal). Asks for an administrator password.
LABEL="com.wixpa.claude-usage-tracker"
echo "Removing Claude Usage Tracker…"
launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null
sudo rm -f "/Library/LaunchAgents/${LABEL}.plist"
rm -f "$HOME/Library/LaunchAgents/${LABEL}.plist"
pkill -f "/Claude Usage Tracker.app/Contents/MacOS/" 2>/dev/null
sudo rm -rf "/Applications/Claude Usage Tracker.app"
rm -rf "$HOME/Library/Application Support/Wixpa/ClaudeUsageTracker"
sudo pkgutil --forget com.claude-usage-tracker.app >/dev/null 2>&1
echo "Done."
