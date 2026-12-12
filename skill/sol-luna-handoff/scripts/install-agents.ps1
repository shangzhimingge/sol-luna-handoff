[CmdletBinding(SupportsShouldProcess = $true)]
param([switch]$AgentsOnly)

$ErrorActionPreference = 'Stop'
$installer = Join-Path $PSScriptRoot 'installer.mjs'
$arguments = @($installer, 'install')
if ($AgentsOnly) { $arguments += '--agents-only' }
$whatIf = -not $PSCmdlet.ShouldProcess('Codex agent and workflow files', 'Install or refresh Sol-Luna-Handoff')
if ($whatIf) { $arguments += '--what-if' }
$output = & node @arguments 2>&1
$output | ForEach-Object { Write-Output $_ }
if ($LASTEXITCODE -ne 0) { throw (($output | Out-String).Trim()) }
