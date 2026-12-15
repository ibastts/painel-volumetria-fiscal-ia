@echo off
title Painel de Volumetria Fiscal - Empresa Demo
cd /d "%~dp0"
echo ========================================================
echo   Iniciando Painel de Volumetria Fiscal - Empresa Demo (segundo plano)...
echo   O navegador sera aberto em http://127.0.0.1:8502
echo ========================================================
start "" pythonw lev.pyw
if errorlevel 1 (
    python lev.py
)
