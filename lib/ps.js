// Executa scripts PowerShell e devolve o objeto $result como JSON.
const { spawn } = require('child_process');

const PRELUDE = [
  "$ProgressPreference = 'SilentlyContinue'",
  "$ErrorActionPreference = 'Continue'",
  'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}',
  '$result = $null',
  ''
].join('\n');

const EPILOGUE = "\nWrite-Output ('@@JSON@@' + (ConvertTo-Json -InputObject $result -Depth 6 -Compress))\n";

function cleanError(text) {
  if (!text) return '';
  const plain = text
    .replace(/#< CLIXML/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/_x000D__x000A_/g, '\n')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('+') && !/^(At line|No linha|CategoryInfo|FullyQualifiedErrorId)/i.test(l));
  return plain.slice(0, 3).join(' ').slice(0, 400);
}

/**
 * @param {string} body  Script PowerShell que deve preencher a variável $result.
 * @param {{timeout?: number}} opts timeout em ms (0 = sem limite)
 */
function runPS(body, { timeout = 120000 } = {}) {
  const script = PRELUDE + body + EPILOGUE;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');

  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true }
    );
    const out = [];
    const err = [];
    let timer = null;
    if (timeout > 0) {
      timer = setTimeout(() => {
        child.kill();
        reject(new Error('A operação demorou demais e foi cancelada.'));
      }, timeout);
    }
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => {
      if (timer) clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      const text = Buffer.concat(out).toString('utf8');
      const idx = text.lastIndexOf('@@JSON@@');
      if (idx < 0) {
        const msg = cleanError(Buffer.concat(err).toString('utf8'));
        return reject(new Error(msg || `PowerShell terminou sem resultado (código ${code}).`));
      }
      try {
        resolve(JSON.parse(text.slice(idx + 8).trim()));
      } catch (e) {
        reject(new Error('Resposta inválida do PowerShell: ' + e.message));
      }
    });
    child.stdin.end();
  });
}

/**
 * Executa um script PowerShell de longa duração que escreve linhas '@@L@@{json}'.
 * Chama onData(obj) para cada linha. Retorna { stop() }.
 */
function runPSStream(body, onData, onExit) {
  const script = PRELUDE + body;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true }
  );
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line.startsWith('@@L@@')) {
        try { onData(JSON.parse(line.slice(5))); } catch { /* ignora linha inválida */ }
      }
    }
  });
  child.on('close', (code) => onExit && onExit(code));
  child.stdin.end();
  return { stop: () => { try { child.kill(); } catch { /* já encerrado */ } } };
}

/** Coloca um valor entre aspas simples do PowerShell, com escape. */
function psq(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

module.exports = { runPS, runPSStream, psq };
