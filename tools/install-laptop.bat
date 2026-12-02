@echo off
rem Install the newest built installer in the real user environment (run via explorer.exe)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-laptop.ps1"
