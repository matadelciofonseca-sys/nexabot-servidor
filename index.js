const http = require('http');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason
} = require('@whiskeysockets/baileys');
const { handleCommand } = require('./commands');

const port = process.env.PORT || 3000;

let sock;
let connected = false;

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info');

  sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'open') {
      connected = true;
      console.log('Bot conectado ao WhatsApp');
    }
    if (connection === 'close') {
      connected = false;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      console.log('Conexao fechada:', statusCode);
      if (statusCode !== DisconnectReason.loggedOut) startBot();
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg.message) return;
    try {
      await handleCommand(sock, msg);
    } catch (e) {
      console.log('Erro no comando:', e);
    }
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });

  if (url.pathname === '/pairing') {
    try {
      const number = (url.searchParams.get('number') || '').replace(/\D/g, '');
      if (!number) return res.end('Falta o numero. Exemplo: /pairing?number=2588XXXXXXXX');
      if (connected) return res.end('Ja esta conectado ✔️');
      if (!sock) return res.end('Bot ainda a iniciar, tenta de novo em 10 segundos');
      const code = await sock.requestPairingCode(number);
      return res.end('Codigo de ligacao: ' + code);
    } catch (e) {
      return res.end('Erro: ' + e.message);
    }
  }

  res.end(connected ? 'NexaBot conectado ✔️' : 'NexaBot a aguardar ligacao');
});

server.listen(port, () => console.log('Servidor na porta ' + port));
startBot();
