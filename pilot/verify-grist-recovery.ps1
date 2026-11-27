param(
    [Parameter(Mandatory = $true)]
    [string]$BackupDirectory
)

$ErrorActionPreference = 'Stop'
$backup = (Resolve-Path -LiteralPath $BackupDirectory).Path
& python (Join-Path $PSScriptRoot 'backup-pilot.py') --verify $backup
if ($LASTEXITCODE -ne 0) { throw 'The backup did not pass the offline check.' }

$name = 'balls-grist-recovery-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$sessionSecret = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$container = $null
try {
    # Start the same image as the pilot without host ports or persistent mounts.
    $arguments = @(
        'run', '--detach', '--rm', '--pull', 'never', '--name', $name, '--network', 'none', '--tmpfs', '/persist',
        '--env', 'APP_HOME_URL=http://127.0.0.1:8484', '--env', 'GRIST_DEFAULT_EMAIL=restore@example.invalid',
        '--env', 'GRIST_SINGLE_ORG=shariki', '--env', 'GRIST_IN_SERVICE=true', '--env', "GRIST_SESSION_SECRET=$sessionSecret",
        '--env', 'GRIST_SANDBOX_FLAVOR=gvisor', '--env', 'GRIST_ALLOW_AUTOMATIC_VERSION_CHECKING=false', 'gristlabs/grist-oss:1.7.22'
    )
    $container = & docker @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated Grist instance.' }
    foreach ($file in @('shzp-pilot.grist', 'manifest.json')) {
        & docker cp (Join-Path $backup $file) "${name}:/tmp/$file"
        if ($LASTEXITCODE -ne 0) { throw "Could not copy $file to the recovery container." }
    }

    @'
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { setTimeout: wait } = require('node:timers/promises');
const base = 'http://127.0.0.1:8484';
const org = base + '/o/shariki';
const cookies = new Map();

async function login() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const health = await fetch(base + '/status', { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (health?.ok) break;
    if (attempt === 29) throw new Error('Isolated Grist did not start.');
    await wait(1000);
  }
  let url = base + '/login';
  for (let redirects = 0; redirects < 8; redirects += 1) {
    const response = await fetch(url, { redirect: 'manual', headers: { Cookie: [...cookies.values()].join('; ') } });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';', 1)[0];
      cookies.set(pair.split('=', 1)[0], pair);
    }
    if (response.ok) return;
    const location = response.headers.get('location');
    if (!location || response.status < 300 || response.status >= 400) throw new Error('Recovery login failed.');
    url = new URL(location, url).href;
    if (new URL(url).origin !== base) throw new Error('Unexpected redirect outside the isolated instance.');
  }
  throw new Error('Recovery login redirected too many times.');
}

async function api(path, options = {}) {
  const response = await fetch(org + '/api/' + path, {
    ...options,
    signal: AbortSignal.timeout(25000),
    headers: { 'X-Requested-With': 'XMLHttpRequest', Cookie: [...cookies.values()].join('; '), ...options.headers },
  });
  if (!response.ok) throw new Error(path.split('/')[0] + ' returned HTTP ' + response.status);
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    if (path === 'docs' && /^[A-Za-z0-9_-]+$/.test(body.trim())) return body.trim();
    throw new Error(path.split('/')[0] + ' did not return JSON.');
  }
}

async function recover() {
  await login();
  const workspaces = await api('orgs/current/workspaces');
  const home = workspaces.find((workspace) => workspace.name === 'Home');
  assert.ok(home, 'Home workspace is missing from the isolated instance.');
  const form = new FormData();
  form.set('workspaceId', String(home.id));
  form.set('upload', new Blob([await readFile('/tmp/shzp-pilot.grist')]), 'shzp-pilot.grist');
  const result = await api('docs', { method: 'POST', body: form });
  const id = result.id ?? result.docId ?? result;
  assert.equal(typeof id, 'string');

  const tables = 'docs/' + encodeURIComponent(id) + '/tables/';
  const [variants, operations] = await Promise.all([
    api(tables + 'Variants/records'),
    api(tables + 'Operations/records'),
  ]);
  const expected = JSON.parse(await readFile('/tmp/manifest.json', 'utf8')).grist;
  assert.equal(variants.records.length, expected.variants);
  assert.equal(operations.records.length, expected.operations);
  const variant = variants.records.find(({ fields }) => fields.Key === '3500-G5');
  assert.ok(variant, 'The reference variant 3500-G5 is missing.');
  const operation = operations.records.find(({ fields }) => fields.Variant === variant.id && fields.Step === 1);
  assert.ok(operation, 'The first operation of the reference variant is missing.');
  const actual = [variant.fields.DiameterUm, variant.fields.Grade, operation.fields.Stage, operation.fields.DiameterMm, operation.fields.SourceCell];
  assert.deepEqual(actual, expected.example);
  console.log('Restored in isolated Grist: ' + expected.variants + ' variants, ' + expected.operations + ' operations. Sample: ' + JSON.stringify(actual));
}

recover().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
'@ | & docker exec -i $name node -
    if ($LASTEXITCODE -ne 0) { throw 'Recovery in the isolated instance failed.' }
}
finally {
    if ($container) {
        $null = & docker stop --time 5 $name
        if ($LASTEXITCODE -ne 0) { Write-Warning "Could not remove the temporary instance $name." }
    }
}
