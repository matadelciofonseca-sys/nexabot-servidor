const http = require('http');
const fs = require('fs');
const pino = require('pino');
const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, Browsers, DisconnectReason } = require('@whiskeysockets/baileys');

const sessoes = {};

async function criarSessao(numero) {
  if (sessoes[numero] && sessoes[numero].sock) return sessoes[numero];
  const pasta = 'sessao-' + numero;
  const { state, saveCreds } = await useMultiFileAuthState(pasta);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    browser: Browsers.ubuntu('Chrome'),
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false
  });
  const sessao = { sock, conectado: false, pronto: null };
  sessao.pronto = new Promise(resolve => { sessao._resolve = resolve; });
  sessoes[numero] = sessao;
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u) => {
    if (u.qr) sessao._resolve();
    if (u.connection === 'open') {
      sessao.conectado = true;
      sessao._resolve();
      console.log('Conectado:', numero);
    }
    if (u.connection === 'close') {
      sessao.conectado = false;
      const codigoErro = u.lastDisconnect?.error?.output?.statusCode;
      delete sessoes[numero];
      if (codigoErro === DisconnectReason.loggedOut) {
        fs.rmSync(pasta, { recursive: true, force: true });
      } else if (state.creds.registered) {
        setTimeout(() => criarSessao(numero), 2000);
      }
    }
  });
  return sessao;
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const numero = (url.searchParams.get('number') || '').replace(/[^0-9]/g, '');
  res.setHeader('Content-Type', 'text/plain');

  if (url.pathname === '/') return res.end('NexaBot servidor online');

  if (url.pathname === '/pairing') {
    if (!numero) return res.end('erro-numero');
    try {
      const sessao = await criarSessao(numero);
      if (sessao.conectado) return res.end('ja-conectado');
      await Promise.race([sessao.pronto, new Promise(r => setTimeout(r, 15000))]);
      await new Promise(r => setTimeout(r, 2000));
      const codigo = await sessao.sock.requestPairingCode(numero);
      return res.end(codigo);
    } catch (e) {
      console.log(e);
      return res.end('erro-' + e.message);
    }
  }

  if (url.pathname === '/status') {
    const sessao = sessoes[numero];
    return res.end(sessao && sessao.conectado ? 'conectado' : 'aguardando');
  }

  res.end('nao-encontrado');
});

servidor.listen(process.env.PORT || 3000, () => console.log('Servidor ligado'));
