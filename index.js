const express = require('express');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason
} = require('@whiskeysockets/baileys');
const { handleCommand } = require('./commands');

const app = express();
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

app.get('/', (req, res) => {
  res.send(connected ? 'NexaBot conectado ✔️' : 'NexaBot a aguardar ligacao');
});

app.get('/pairing', async (req, res) => {
  try {
    const number = (req.query.number || '').replace(/\D/g, '');
    if (!number) return res.send('Falta o numero. Exemplo: /pairing?number=2588XXXXXXXX');
    if (connected) return res.send('Ja esta conectado ✔️');
    if (!sock) return res.send('Bot ainda a iniciar, tenta de novo em 10 segundos');
    const code = await sock.requestPairingCode(number);
    res.send('Codigo de ligacao: ' + code);
  } catch (e) {
    res.send('Erro: ' + e.message);
  }
});

app.listen(port, () => console.log('Servidor na porta ' + port));
startBot();
