import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const source = path.join(import.meta.dirname, 'run_windows.ps1');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pla profile launch test '));
const fixture = path.join(root, 'chrome profile');
try {
  await fs.mkdir(path.join(fixture, 'Default'), { recursive: true });
  await fs.mkdir(path.join(fixture, 'Profile 1'));
  const ps = `
param($Source, $ProfileRoot)
$tokens=$null; $errors=$null
$tree=[System.Management.Automation.Language.Parser]::ParseFile($Source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw $errors[0]}
$all=@($tree.EndBlock.Statements)
$first=($all | Where-Object {$_.Extent.Text.StartsWith('$ChromeProfileDirectory =')})
$last=($all | Where-Object {$_.Extent.Text.StartsWith('if (Test-Path -LiteralPath $ChromeLocalState)')})
$text=[IO.File]::ReadAllText($Source)
$selection=$text.Substring($first.Extent.StartOffset,$last.Extent.EndOffset-$first.Extent.StartOffset)
$ChromeProfile=$ProfileRoot
Invoke-Expression $selection
$argAssignment=$tree.Find({param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$ChromeArgs'},$true)
Invoke-Expression $argAssignment.Extent.Text
[pscustomobject]@{Profile=$ChromeProfileDirectory;Args=$ChromeArgs}|ConvertTo-Json -Compress
`;
  const harness = path.join(root, 'verify.ps1');
  await fs.writeFile(harness, ps);
  for (const [saved, expected] of [['Default','Default'],['Profile 1','Profile 1'],['../other','Default'],['Profile 99','Default']]) {
    await fs.writeFile(path.join(fixture, 'Local State'), JSON.stringify({ profile: { last_used: saved } }));
    const output = spawnSync('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',harness,'-Source',source,'-ProfileRoot',fixture], { encoding:'utf8' });
    assert.equal(output.status,0,output.stderr);
    const result=JSON.parse(output.stdout.trim());
    assert.equal(result.Profile,expected);
    assert.ok(result.Args.includes(`--profile-directory="${expected}"`));
    assert.ok(result.Args.includes(`--user-data-dir="${fixture}"`));
    assert.ok(result.Args.includes('https://www.realnetpro.com/'));
  }
  console.log('PASS: existing profile selection, missing/unsafe profile fallback, quoted paths and explicit startup page');
} finally {
  await fs.rm(root,{recursive:true,force:true});
}
