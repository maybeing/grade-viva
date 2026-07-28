@echo off
setlocal
cd /d "%~dp0"
title Grade Viva - API e Banco de Dados

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js nao foi encontrado.
  echo Instale o Node.js 22.5.0 ou superior e execute novamente.
  echo.
  pause
  exit /b 1
)

echo.
echo Iniciando Grade Viva...
echo Esta janela deve permanecer aberta enquanto o sistema estiver em uso.
echo.
node --no-warnings scripts\launcher.cjs

if errorlevel 1 (
  echo.
  echo O Grade Viva nao conseguiu iniciar.
  echo Consulte o erro acima e o arquivo logs\inicializacao.log.
  echo.
  pause
)
