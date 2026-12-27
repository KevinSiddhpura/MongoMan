// The real Windows clipboard. Only for GitHub's computers, because on somebody's own it would replace what they copied.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const REAL = process.platform === 'win32' && Boolean(process.env.CI);
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const run = (script) => spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Sta', '-Command', `Add-Type -AssemblyName System.Windows.Forms; ${script}`], { encoding: 'utf8', windowsHide: true }).stdout.trim();
export const readClipboard = () => Buffer.from(run('[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))'), 'base64').toString();
/** What kinds of data are on it. */
export const clipboardKinds = () => run("[Console]::Out.Write([Windows.Forms.Clipboard]::GetDataObject().GetFormats($false) -join ',')").split(',');
export const writeClipboard = (text) => run(`[Windows.Forms.Clipboard]::SetText('${text}')`);
