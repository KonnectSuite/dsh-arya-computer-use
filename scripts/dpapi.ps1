# Arya Computer Use - password vault DPAPI helper.
#
# Reads base64 from stdin, writes base64 to stdout. The secret travels over the
# pipe only: never on the command line, never in this process's arguments.
# Windows DPAPI, CurrentUser scope, with a fixed application entropy string, so
# only this Windows account on this machine can decrypt the vault.
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('protect', 'unprotect')]
  [string]$Mode
)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Security
  $raw = [Console]::In.ReadToEnd()
  if ($null -eq $raw) { throw 'no input' }
  $text = $raw.Trim()
  if ($text.Length -eq 0) { throw 'no input' }
  $bytes = [Convert]::FromBase64String($text)
  $entropy = [Text.Encoding]::UTF8.GetBytes('AryaComputerUse.Vault.v1')
  if ($Mode -eq 'protect') {
    $out = [Security.Cryptography.ProtectedData]::Protect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  } else {
    $out = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  }
  [Console]::Out.Write([Convert]::ToBase64String($out))
} catch {
  [Console]::Error.WriteLine('dpapi ' + $Mode + ' failed: ' + $_.Exception.Message)
  exit 1
}
