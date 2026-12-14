@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul

where python >nul 2>nul
if errorlevel 1 (
  echo.
  echo Python nao foi encontrado no PATH.
  echo Instale o Python ou abra o arquivo index.html diretamente no navegador.
  echo.
  pause
  exit /b 1
)

echo.
echo   Leitor  -  http://localhost:8765
echo   Feche esta janela para encerrar o servidor.
echo.

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 900; Start-Process 'http://localhost:8765/'"
python -m http.server 8765 --bind 127.0.0.1
