const http = require('http');
const fs = require('fs');
const pino = require('pino');
const { default: makeWASocket, useMultiFileAuthState } = require('@whiskeysockets/baileys');

const sessoes = {};

async function criarSessao(numero) {
  if (sessoes[numero] && sessoes[numero].sock) return sessoes[numero];
  const pasta = 'sessao-' + numero;
  const { state, saveCreds } = await useMultiFileAuthState(pasta);
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false
  });
  sessoes[numero] = { sock, conectado: false };
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u) => {
    if (u.connection === 'open') {
      sessoes[numero].conectado = true;
      console.log('Conectado:', numero);
    }
    if (u.connection === 'close') {
      sessoes[numero].conectado = false;
      const codigoErro = u.lastDisconnect?.error?.output?.statusCode;
      if (codigoErro === 401) {
        fs.rmSync(pasta, { recursive: true, force: true });
        delete sessoes[numero];
      }
    }
  });
  return sessoes[numero];
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const numero = (url.searchParams.get('number') || '').replace(/[^0-9]/g, '');
  res.setHeader('Content-Type', 'text/plain');

  if (url.pathname === '/') {
    return res.end('NexaBot servidor online');
  }

  if (url.pathname === '/pairing') {
    if (!numero) return res.end('erro-numero');
    try {
      const sessao = await criarSessao(numero);
      if (sessao.conectado) return res.end('ja-conectado');
      await new Promise(r => setTimeout(r, 3000));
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

servidor.listen(process.env.PORT || 3000, () => {
  console.log('Servidor ligado');
});
