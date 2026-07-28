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

node --no-warnings scripts\launcher.cjs --no-open

if errorlevel 1 pause
