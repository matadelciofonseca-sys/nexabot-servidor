process.on('unhandledRejection', e => console.log('Erro ignorado:', e?.message || e));
process.on('uncaughtException', e => console.log('Erro ignorado:', e?.message || e));
const http = require('http');
const fs = require('fs');
const pino = require('pino');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } = require('@whiskeysockets/baileys');
const { handleCommand } = require('./commands');

const port = process.env.PORT || 3000;
const sessions = new Map();
const seen = new Set();

async function startSession(number) {
  if (sessions.has(number)) return sessions.get(number);
  const s = { number, sock: null, connected: false, qrReady: false, pairingCode: null, pairingAt: 0, starting: true };
  sessions.set(number, s);
  try {
    const { state, saveCreds } = await useMultiFileAuthState('sessions/' + number);
    const { version } = await fetchLatestBaileysVersion();
    const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), printQRInTerminal: false, browser: Browsers.ubuntu('Chrome'), syncFullHistory: false });
    s.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', u => {
      if (u.qr) { s.qrReady = true; console.log(number, 'pronto para pairing'); }
      if (u.connection === 'open') { s.connected = true; s.starting = false; s.pairingCode = null; console.log(number, 'bot conectado'); }
      if (u.connection === 'close') {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        console.log(number, 'conexao fechada', code);
        s.connected = false; s.qrReady = false; s.pairingCode = null; s.starting = false;
        sessions.delete(number);
        if (code === DisconnectReason.loggedOut) fs.rmSync('sessions/' + number, { recursive: true, force: true });
        else setTimeout(() => startSession(number), 5000);
      }
    });
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const msg of messages) {
        if (!msg.message || seen.has(msg.key.id)) continue;
        if (type !== 'notify' && !(type === 'append' && msg.key.fromMe)) continue;
        const ts = Number(msg.messageTimestamp || 0);
        if (ts && Date.now() / 1000 - ts > 120) continue;
        seen.add(msg.key.id);
        try { await handleCommand(sock, msg); } catch (e) { console.log(number, 'erro comando', e.message); }
      }
    });
  } catch (e) {
    console.log(number, 'erro iniciar', e.message);
    sessions.delete(number);
    setTimeout(() => startSession(number), 5000);
  }
  return s;
}

// Restaurar sessões já ligadas
try {
  for (const n of fs.readdirSync('sessions')) {
    try {
      const creds = JSON.parse(fs.readFileSync('sessions/' + n + '/creds.json'));
      if (creds.registered) startSession(n);
    } catch {}
  }
} catch {}

const page = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<title>NexaBot</title><body style="font-family:sans-serif;text-align:center;padding:30px">
<h2>🤖 NexaBot</h2><p>Mete o teu número com código do país</p>
<input id=n placeholder="25887xxxxxxx" style="font-size:20px;padding:12px;width:90%">
<br><br><button onclick="ligar()" style="font-size:20px;padding:12px 30px">Gerar código</button>
<h1 id=c></h1><p id=s>WhatsApp > Aparelhos ligados > Ligar com número de telefone</p>
<script>
async function ligar(){
 c.textContent='A gerar...';
 const r=await fetch('/pairing?number='+n.value.replace(/\\D/g,''));
 c.textContent=await r.text();
}
</script></body>`;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/pairing') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const number = (url.searchParams.get('number') || '').replace(/\D/g, '');
    if (number.length < 10) return res.end('Número inválido');
    const s = await startSession(number);
    if (s.connected) return res.end('Já está conectado ✔️');
    if (s.pairingCode && Date.now() - s.pairingAt < 120000) return res.end(s.pairingCode);
    for (let i = 0; i < 30 && !s.qrReady && !s.connected; i++) await new Promise(r => setTimeout(r, 1000));
    if (s.connected) return res.end('Já está conectado ✔️');
    if (!s.qrReady) return res.end('Espera 10 segundos e tenta outra vez');
    try {
      s.pairingCode = await s.sock.requestPairingCode(number);
      s.pairingAt = Date.now();
      console.log(number, 'codigo gerado');
      return res.end(s.pairingCode);
    } catch (e) { return res.end('Erro: ' + e.message); }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(port, () => console.log('Servidor na porta ' + port));
