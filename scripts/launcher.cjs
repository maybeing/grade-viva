const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const rootDir = path.resolve(__dirname, '..');
process.chdir(rootDir);

function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function readEnvironmentFile(filePath) {
  const values = {};
  if (!fs.existsSync(filePath)) return values;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;
    values[trimmed.slice(0, separator).trim()] = trimmed.slice(separator + 1).trim();
  }
  return values;
}

function ensureEnvironmentFile() {
  const environmentPath = path.join(rootDir, '.env');
  if (!fs.existsSync(environmentPath)) {
    const secret = crypto.randomBytes(48).toString('base64');
    const content = [
      'PORT=3333',
      'HOST=127.0.0.1',
      'DATABASE_PATH=./data/grade-viva.sqlite',
      `JWT_SECRET=${secret}`,
      'ACCESS_TOKEN_MINUTES=15',
      'REFRESH_TOKEN_DAYS=7',
      'COOKIE_SECURE=false',
      ''
    ].join('\r\n');
    fs.writeFileSync(environmentPath, content, 'utf8');
    console.log('Configuração segura criada em .env');
  }
  return readEnvironmentFile(environmentPath);
}

function canListen(host, port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

async function selectPort(host, preferredPort) {
  for (let port = preferredPort; port <= preferredPort + 10; port += 1) {
    if (await canListen(host, port)) return port;
  }
  throw new Error(`Nenhuma porta disponível entre ${preferredPort} e ${preferredPort + 10}.`);
}

function openBrowser(url) {
  if (process.argv.includes('--no-open')) return;
  let command;
  let args;
  if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', url];
  } else if (process.platform === 'darwin') {
    command = 'open';
    args = [url];
  } else {
    command = 'xdg-open';
    args = [url];
  }
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.unref();
}

async function main() {
  const nodeVersion = process.versions.node;
  if (compareVersions(nodeVersion, '22.5.0') < 0) {
    console.error('');
    console.error(`Node.js ${nodeVersion} detectado.`);
    console.error('O Grade Viva requer Node.js 22.5.0 ou superior porque utiliza o banco SQLite nativo do Node.');
    console.error('Atualize para a versão LTS atual e execute novamente.');
    console.error('');
    process.exitCode = 1;
    return;
  }

  fs.mkdirSync(path.join(rootDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'logs'), { recursive: true });

  const environment = ensureEnvironmentFile();
  const host = environment.HOST || '127.0.0.1';
  const preferredPort = Number(environment.PORT) || 3333;
  const port = await selectPort(host, preferredPort);

  process.env.HOST = host;
  process.env.PORT = String(port);

  const logPath = path.join(rootDir, 'logs', 'inicializacao.log');
  fs.writeFileSync(
    logPath,
    `[${new Date().toISOString()}] Inicialização solicitada com Node.js ${nodeVersion}.\n`,
    'utf8'
  );

  try {
    const serverModule = await import(pathToFileURL(path.join(rootDir, 'src', 'server.js')).href);
    const configModule = await import(pathToFileURL(path.join(rootDir, 'src', 'config.js')).href);
    const server = serverModule.createGradeVivaServer();

    server.on('error', (error) => {
      fs.appendFileSync(logPath, `${error.stack || error.message}\n`, 'utf8');
      console.error('');
      if (error.code === 'EADDRINUSE') {
        console.error(`A porta ${port} já está em uso.`);
      } else if (error.code === 'EACCES') {
        console.error(`Sem permissão para usar ${host}:${port}.`);
      } else {
        console.error('A API não pôde ser iniciada:');
        console.error(error);
      }
      console.error(`Consulte o log: ${logPath}`);
      process.exitCode = 1;
    });

    server.listen(port, host, () => {
      const url = `http://${host}:${port}`;
      const message = [
        '',
        'Grade Viva iniciado com sucesso.',
        `Endereço: ${url}`,
        `Banco de dados: ${configModule.config.databasePath}`,
        `Log: ${logPath}`,
        '',
        'Mantenha esta janela aberta.',
        'Para encerrar, pressione Ctrl+C.',
        ''
      ].join('\n');
      console.log(message);
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] Servidor disponível em ${url}.\n`, 'utf8');
      openBrowser(url);
    });

    const shutdown = () => {
      console.log('\nEncerrando Grade Viva...');
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 5000).unref();
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (error) {
    fs.appendFileSync(logPath, `${error.stack || error.message}\n`, 'utf8');
    console.error('');
    console.error('A API encerrou durante a inicialização.');
    console.error(error?.message || error);
    if (String(error?.message || '').includes('node:sqlite')) {
      console.error('Atualize o Node.js para a versão 22.5.0 ou superior.');
    }
    console.error(`Consulte o log: ${logPath}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
