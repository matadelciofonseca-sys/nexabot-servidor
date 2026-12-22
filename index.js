process.on('unhandledRejection', (e) => console.log('Erro ignorado:', e?.message || e));
process.on('uncaughtException', (e) => console.log('Erro ignorado:', e?.message || e));
const http = require('http');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers
} = require('@whiskeysockets/baileys');
const { handleCommand } = require('./commands');

const port = process.env.PORT || 3000;
let sock;
let connected = false;
let starting = false;
let qrReady = false;
let pairingCode = null;
let pairingAt = 0;

async function startBot() {
  if (starting) return;
  starting = true;
  qrReady = false;
  pairingCode = null;
  try {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: Browsers.ubuntu('Chrome'),
      syncFullHistory: false
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        qrReady = true;
        console.log('Pronto para pairing');
      }
      if (connection === 'open') {
        connected = true;
        starting = false;
        console.log('Bot conectado ao WhatsApp');
      }
      if (connection === 'close') {
        connected = false;
        starting = false;
        qrReady = false;
        pairingCode = null;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        console.log('Conexao fechada:', statusCode);
        if (statusCode !== DisconnectReason.loggedOut) {
          setTimeout(startBot, 5000);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      const msg = messages[0];
      if (!msg.message) return;
      try { await handleCommand(sock, msg); }
      catch (e) { console.log('Erro no comando:', e); }
    });
  } catch (e) {
    starting = false;
    console.log('Erro ao iniciar:', e);
    setTimeout(startBot, 5000);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  if (url.pathname === '/pairing') {
    try {
      const number = (url.searchParams.get('number') || '').replace(/\D/g, '');
      if (!number) return res.end('Falta o numero');
      if (connected) return res.end('Ja esta conectado');
      if (pairingCode && Date.now() - pairingAt < 120000) {
        return res.end('Codigo de ligacao: ' + pairingCode);
      }
      for (let i = 0; i < 30 && !qrReady; i++) {
        await new Promise(r => setTimeout(r, 1000));
      }
      if (!sock || !qrReady) return res.end('Ainda nao esta pronto, espera 10 segundos e tenta outra vez');
      pairingCode = await sock.requestPairingCode(number);
      pairingAt = Date.now();
      console.log('Codigo gerado para', number);
      return res.end('Codigo de ligacao: ' + pairingCode);
    } catch (e) {
      pairingCode = null;
      return res.end('Erro: ' + e.message);
    }
  }
  res.end(connected ? 'NexaBot conectado' : 'NexaBot a aguardar ligacao');
});

server.listen(port, () => console.log('Servidor na porta ' + port));
startBot();
