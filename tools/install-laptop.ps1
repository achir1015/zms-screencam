# 安裝最新建好的安裝檔到這台電腦（由 install-laptop.bat 經 explorer.exe 呼叫，才會裝到真實的 %LOCALAPPDATA%）
$here = Split-Path -Parent $PSScriptRoot
$log = Join-Path $here 'install-laptop.log'
$setup = Get-ChildItem (Join-Path $here 'dist-installer') -Filter 'ZMSScreenCam-Setup-*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $setup) { '找不到安裝檔' | Out-File $log -Encoding utf8; exit 1 }
"$(Get-Date) 安裝 $($setup.Name)" | Out-File $log -Encoding utf8
# 先正常關閉執行中的程式
Get-Process ZMSScreenCam -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }
Start-Sleep -Seconds 3
$p = Start-Process $setup.FullName -ArgumentList '/VERYSILENT','/CURRENTUSER','/SUPPRESSMSGBOXES','/NORESTART','/TASKS=desktopicon' -PassThru
$p.WaitForExit(600000) | Out-Null
"結束代碼 $($p.ExitCode)" | Out-File $log -Append -Encoding utf8
$exe = Join-Path $env:LOCALAPPDATA 'Programs\ZMSScreenCam\ZMSScreenCam.exe'
if (Test-Path $exe) { "已安裝 $exe $((Get-Item $exe).VersionInfo.FileVersion)" | Out-File $log -Append -Encoding utf8 } else { '沒有找到安裝後的程式' | Out-File $log -Append -Encoding utf8 }
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '資料助秘簡報與螢幕錄影.lnk'
"桌面捷徑：$(Test-Path $lnk)" | Out-File $log -Append -Encoding utf8
'完成' | Out-File $log -Append -Encoding utf8
