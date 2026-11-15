@echo off
chcp 65001 >nul
title IncluAula
cd /d "%~dp0"
set "NODE=node"
where node >NUL 2>nul
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" (set "NODE=%ProgramFiles%\nodejs\node.exe") else if exist "%ProgramFiles(x86)%\nodejs\node.exe" (set "NODE=%ProgramFiles(x86)%\nodejs\node.exe") else if exist "%LocalAppData%\Programs\nodejs\node.exe" (set "NODE=%LocalAppData%\Programs\nodejs\node.exe") else (
    echo No se encontro Node.js. Reinicia el PC y vuelve a abrir este archivo.
    pause
    exit /b
  )
)
if not exist server.js (
  echo No se encuentra server.js. Extrae primero el zip ^(clic derecho - Extraer todo^) y abre este archivo desde la carpeta incluaula.
  pause
  exit /b
)
echo Iniciando IncluAula... no cierres esta ventana mientras uses el sistema.
start "" cmd /c "timeout /t 3 >NUL & start http://localhost:3000"
"%NODE%" --disable-warning=ExperimentalWarning server.js
pause
