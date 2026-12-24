process.on('unhandledRejection', e => console.log('Erro ignorado:', e?.message || e));
process.on('uncaughtException', e => console.log('Erro ignorado:', e?.message || e));
const http = require('http');
const pino = require('pino');
const { MongoClient } = require('mongodb');
const { default: makeWASocket, DisconnectReason, fetchLatestBaileysVersion, Browsers, BufferJSON, initAuthCreds, proto } = require('@whiskeysockets/baileys');
const { handleCommand } = require('./commands');

const port = process.env.PORT || 3000;
const sessions = new Map();
const seen = new Set();
const pausados = new Set();
let colecao = null;
let banco = null;

async function ligarMongo() {
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  banco = client.db('nexabot');
  colecao = banco.collection('sessoes');
  console.log('Mongo ligado ✔️');
}

async function ler(number, key) {
  const doc = await colecao.findOne({ _id: number + ':' + key });
  return doc ? JSON.parse(doc.value, BufferJSON.reviver) : null;
}
async function gravar(number, key, data) {
  await colecao.updateOne(
    { _id: number + ':' + key },
    { $set: { value: JSON.stringify(data, BufferJSON.replacer) } },
    { upsert: true }
  );
}
async function apagar(number, key) {
  await colecao.deleteOne({ _id: number + ':' + key });
}

async function useMongoAuthState(number) {
  const creds = (await ler(number, 'creds')) || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          await Promise.all(ids.map(async id => {
            let value = await ler(number, type + '-' + id);
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }));
          return data;
        },
        set: async (data) => {
          const tarefas = [];
          for (const type in data) {
            for (const id in data[type]) {
              const value = data[type][id];
              const key = type + '-' + id;
              tarefas.push(value ? gravar(number, key, value) : apagar(number, key));
            }
          }
          await Promise.all(tarefas);
        }
      }
    },
    saveCreds: () => gravar(number, 'creds', creds)
  };
}

function capturarNome(s, sock, state) {
  const nome = sock?.user?.name || sock?.user?.verifiedName || state?.creds?.me?.name || state?.creds?.me?.verifiedName || '';
  if (nome) s.nome = nome;
  const numero = (sock?.user?.id || state?.creds?.me?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
  if (numero) s.numeroReal = numero;
  return s.nome;
}

async function startSession(number) {
  if (sessions.has(number)) return sessions.get(number);
  const s = { number, sock: null, connected: false, qrReady: false, qr: null, pairingCode: null, pairingAt: 0, starting: true, nome: '', numeroReal: '' };
  sessions.set(number, s);
  try {
    const { state, saveCreds } = await useMongoAuthState(number);
    capturarNome(s, null, state);
    const { version } = await fetchLatestBaileysVersion();
    const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), printQRInTerminal: false, browser: Browsers.ubuntu('Chrome'), syncFullHistory: false });
    s.sock = sock;
    sock.ev.on('creds.update', u => {
      if (u?.me?.name) s.nome = u.me.name;
      if (u?.me?.verifiedName && !s.nome) s.nome = u.me.verifiedName;
      capturarNome(s, sock, state);
      saveCreds();
    });
    sock.ev.on('contacts.upsert', contactos => {
      for (const c of contactos) {
        const num = (c.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (num && num === s.numeroReal && (c.notify || c.name)) s.nome = c.notify || c.name;
      }
    });
    sock.ev.on('contacts.update', contactos => {
      for (const c of contactos) {
        const num = (c.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (num && num === s.numeroReal && (c.notify || c.name)) s.nome = c.notify || c.name;
      }
    });
    sock.ev.on('connection.update', async u => {
      if (u.qr) { s.qrReady = true; s.qr = u.qr; console.log(number, 'pronto para pairing'); }
      if (u.connection === 'open') {
        s.connected = true; s.starting = false; s.pairingCode = null; s.qr = null;
        capturarNome(s, sock, state);
        setTimeout(() => capturarNome(s, sock, state), 3000);
        setTimeout(() => capturarNome(s, sock, state), 10000);
        console.log(number, 'bot conectado', s.nome, s.numeroReal);
      }
      if (u.connection === 'close') {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        console.log(number, 'conexao fechada', code);
        s.connected = false; s.qrReady = false; s.qr = null; s.pairingCode = null; s.starting = false;
        sessions.delete(number);
        if (code === DisconnectReason.loggedOut) {
          await colecao.deleteMany({ _id: { $regex: '^' + number + ':' } });
        } else setTimeout(() => startSession(number), 5000);
      }
    });
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const msg of messages) {
        if (msg.key.fromMe && msg.pushName) s.nome = msg.pushName;
      }
      if (pausados.has(number)) return;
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
  const number = (url.searchParams.get('number') || '').replace(/\D/g, '');
  if (url.pathname === '/entregue') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    try {
      if ((url.searchParams.get('chave') || '') !== (process.env.APP_CHAVE || 'nexabot2026')) return res.end('chave errada');
      const referencia = (url.searchParams.get('referencia') || '').trim().toUpperCase();
      if (!referencia) return res.end('sem referencia');
      const s = sessions.get(number);
      if (!s || !s.connected || !s.sock) return res.end('bot desligado');
      const col = banco.collection('comprovantes');
      const doc = await col.findOne({ _id: { $regex: ':' + referencia + '$' } });
      if (!doc) return res.end('nao encontrado');
      if (doc.entregue) return res.end('ja entregue');
      const grupo = doc._id.split(':')[0];
      await col.updateOne({ _id: doc._id }, { $set: { entregue: true, entregueEm: new Date() } });
      const numeroCliente = String(doc.numeroCliente || doc.numero || '');
      const numeroCompleto = numeroCliente.startsWith('258') ? numeroCliente : '258' + numeroCliente;
      const agora = new Date().toLocaleString('pt-MZ', {
        timeZone: 'Africa/Maputo',
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
      await s.sock.sendMessage(grupo, {
        text: '✅ *ENTREGA CONCLUÍDA* 🇲🇿\n' +
          '━━━━━━━━━━━━━━━━━━\n' +
          '📢 *Referência:* ' + referencia + '\n' +
          '☎️ *Número:* ' + numeroCompleto + '\n' +
          '📦 *Pacote:* ' + (doc.pacote || '---') + '\n' +
          '⏰ *Data/Hora:* ' + agora + '\n' +
          '━━━━━━━━━━━━━━━━━━\n\n' +
          '😎 *NEXABOT concluiu a missão.* Boa navegação! 📶'
      });
      console.log(number, 'entrega confirmada pelo app', referencia);
      return res.end('ok');
    } catch (e) {
      console.log('erro entregue app', e.message);
      return res.end('erro: ' + e.message);
    }
  }
  if (url.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const s = sessions.get(number);
    if (s && s.connected) {
      if (!s.nome) {
        try {
          const creds = await ler(number, 'creds');
          if (creds?.me?.name) s.nome = creds.me.name;
          else if (creds?.me?.verifiedName) s.nome = creds.me.verifiedName;
          if (!s.numeroReal && creds?.me?.id) s.numeroReal = creds.me.id.split(':')[0].split('@')[0].replace(/\D/g, '');
        } catch {}
      }
      const estado = pausados.has(number) ? 'pausado' : 'conectado';
      return res.end(estado + '\n' + (s.nome || '') + '\n' + (s.numeroReal || number));
    }
    return res.end('desconectado');
  }
  if (url.pathname === '/qr') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    if (number.length < 10) return res.end('Número inválido');
    const s = await startSession(number);
    if (s.connected) return res.end('conectado');
    for (let i = 0; i < 30 && !s.qr && !s.connected; i++) await new Promise(r => setTimeout(r, 1000));
    if (s.connected) return res.end('conectado');
    return res.end(s.qr || 'espera');
  }
  if (url.pathname === '/desconectar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const s = sessions.get(number);
    pausados.delete(number);
    sessions.delete(number);
    try { if (s && s.sock) await s.sock.logout(); } catch {}
    try { await colecao.deleteMany({ _id: { $regex: '^' + number + ':' } }); } catch {}
    try { await colecao.deleteOne({ _id: 'pausado:' + number }); } catch {}
    console.log(number, 'bot desconectado');
    return res.end('desconectado');
  }
  if (url.pathname === '/pausar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    pausados.add(number);
    try { await colecao.updateOne({ _id: 'pausado:' + number }, { $set: { value: '1' } }, { upsert: true }); } catch {}
    console.log(number, 'bot pausado');
    return res.end('pausado');
  }
  if (url.pathname === '/ligar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    pausados.delete(number);
    try { await colecao.deleteOne({ _id: 'pausado:' + number }); } catch {}
    if (number.length >= 10) startSession(number);
    console.log(number, 'bot ligado');
    return res.end('ligado');
  }
  if (url.pathname === '/pairing') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    if (number.length < 10) return res.end('Número inválido');
    const s = await startSession(number);
    if (s.connected) return res.end('conectado');
    if (s.pairingCode && Date.now() - s.pairingAt < 120000) return res.end(s.pairingCode);
    for (let i = 0; i < 30 && !s.qrReady && !s.connected; i++) await new Promise(r => setTimeout(r, 1000));
    if (s.connected) return res.end('conectado');
    if (!s.qrReady) return res.end('espera');
    try {
      s.pairingCode = await s.sock.requestPairingCode(number);
      s.pairingAt = Date.now();
      console.log(number, 'codigo gerado');
      return res.end(s.pairingCode);
    } catch (e) { return res.end('Erro: ' + e.message); }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(port, async () => {
  console.log('Servidor na porta ' + port);
  await ligarMongo();
  const paus = await colecao.find({ _id: { $regex: '^pausado:' } }).toArray();
  for (const doc of paus) pausados.add(doc._id.split(':')[1]);
  const docs = await colecao.find({ _id: { $regex: ':creds$' } }).toArray();
  for (const doc of docs) {
    try {
      const creds = JSON.parse(doc.value, BufferJSON.reviver);
      if (creds.registered) startSession(doc._id.split(':')[0]);
    } catch {}
  }
});process.on('unhandledRejection', e => console.log('Erro ignorado:', e?.message || e));
process.on('uncaughtException', e => console.log('Erro ignorado:', e?.message || e));
const http = require('http');
const pino = require('pino');
const { MongoClient } = require('mongodb');
const { default: makeWASocket, DisconnectReason, fetchLatestBaileysVersion, Browsers, BufferJSON, initAuthCreds, proto } = require('@whiskeysockets/baileys');
const { handleCommand } = require('./commands');

const port = process.env.PORT || 3000;
const sessions = new Map();
const seen = new Set();
const pausados = new Set();
let colecao = null;
let banco = null;

async function ligarMongo() {
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  banco = client.db('nexabot');
  colecao = banco.collection('sessoes');
  console.log('Mongo ligado ✔️');
}

async function ler(number, key) {
  const doc = await colecao.findOne({ _id: number + ':' + key });
  return doc ? JSON.parse(doc.value, BufferJSON.reviver) : null;
}
async function gravar(number, key, data) {
  await colecao.updateOne(
    { _id: number + ':' + key },
    { $set: { value: JSON.stringify(data, BufferJSON.replacer) } },
    { upsert: true }
  );
}
async function apagar(number, key) {
  await colecao.deleteOne({ _id: number + ':' + key });
}

async function useMongoAuthState(number) {
  const creds = (await ler(number, 'creds')) || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          await Promise.all(ids.map(async id => {
            let value = await ler(number, type + '-' + id);
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }));
          return data;
        },
        set: async (data) => {
          const tarefas = [];
          for (const type in data) {
            for (const id in data[type]) {
              const value = data[type][id];
              const key = type + '-' + id;
              tarefas.push(value ? gravar(number, key, value) : apagar(number, key));
            }
          }
          await Promise.all(tarefas);
        }
      }
    },
    saveCreds: () => gravar(number, 'creds', creds)
  };
}

function capturarNome(s, sock, state) {
  const nome = sock?.user?.name || sock?.user?.verifiedName || state?.creds?.me?.name || state?.creds?.me?.verifiedName || '';
  if (nome) s.nome = nome;
  const numero = (sock?.user?.id || state?.creds?.me?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
  if (numero) s.numeroReal = numero;
  return s.nome;
}

async function startSession(number) {
  if (sessions.has(number)) return sessions.get(number);
  const s = { number, sock: null, connected: false, qrReady: false, qr: null, pairingCode: null, pairingAt: 0, starting: true, nome: '', numeroReal: '' };
  sessions.set(number, s);
  try {
    const { state, saveCreds } = await useMongoAuthState(number);
    capturarNome(s, null, state);
    const { version } = await fetchLatestBaileysVersion();
    const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), printQRInTerminal: false, browser: Browsers.ubuntu('Chrome'), syncFullHistory: false });
    s.sock = sock;
    sock.ev.on('creds.update', u => {
      if (u?.me?.name) s.nome = u.me.name;
      if (u?.me?.verifiedName && !s.nome) s.nome = u.me.verifiedName;
      capturarNome(s, sock, state);
      saveCreds();
    });
    sock.ev.on('contacts.upsert', contactos => {
      for (const c of contactos) {
        const num = (c.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (num && num === s.numeroReal && (c.notify || c.name)) s.nome = c.notify || c.name;
      }
    });
    sock.ev.on('contacts.update', contactos => {
      for (const c of contactos) {
        const num = (c.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (num && num === s.numeroReal && (c.notify || c.name)) s.nome = c.notify || c.name;
      }
    });
    sock.ev.on('connection.update', async u => {
      if (u.qr) { s.qrReady = true; s.qr = u.qr; console.log(number, 'pronto para pairing'); }
      if (u.connection === 'open') {
        s.connected = true; s.starting = false; s.pairingCode = null; s.qr = null;
        capturarNome(s, sock, state);
        setTimeout(() => capturarNome(s, sock, state), 3000);
        setTimeout(() => capturarNome(s, sock, state), 10000);
        console.log(number, 'bot conectado', s.nome, s.numeroReal);
      }
      if (u.connection === 'close') {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        console.log(number, 'conexao fechada', code);
        s.connected = false; s.qrReady = false; s.qr = null; s.pairingCode = null; s.starting = false;
        sessions.delete(number);
        if (code === DisconnectReason.loggedOut) {
          await colecao.deleteMany({ _id: { $regex: '^' + number + ':' } });
        } else setTimeout(() => startSession(number), 5000);
      }
    });
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const msg of messages) {
        if (msg.key.fromMe && msg.pushName) s.nome = msg.pushName;
      }
      if (pausados.has(number)) return;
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
  const number = (url.searchParams.get('number') || '').replace(/\D/g, '');
  if (url.pathname === '/entregue') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    try {
      if ((url.searchParams.get('chave') || '') !== (process.env.APP_CHAVE || 'nexabot2026')) return res.end('chave errada');
      const referencia = (url.searchParams.get('referencia') || '').trim().toUpperCase();
      if (!referencia) return res.end('sem referencia');
      const s = sessions.get(number);
      if (!s || !s.connected || !s.sock) return res.end('bot desligado');
      const col = banco.collection('comprovantes');
      const doc = await col.findOne({ _id: { $regex: ':' + referencia + '$' } });
      if (!doc) return res.end('nao encontrado');
      if (doc.entregue) return res.end('ja entregue');
      const grupo = doc._id.split(':')[0];
      await col.updateOne({ _id: doc._id }, { $set: { entregue: true, entregueEm: new Date() } });
      const numeroCliente = String(doc.numeroCliente || doc.numero || '');
      const numeroCompleto = numeroCliente.startsWith('258') ? numeroCliente : '258' + numeroCliente;
      const agora = new Date().toLocaleString('pt-MZ', {
        timeZone: 'Africa/Maputo',
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
      await s.sock.sendMessage(grupo, {
        text: '✅ *ENTREGA CONCLUÍDA* 🇲🇿\n' +
          '━━━━━━━━━━━━━━━━━━\n' +
          '📢 *Referência:* ' + referencia + '\n' +
          '☎️ *Número:* ' + numeroCompleto + '\n' +
          '📦 *Pacote:* ' + (doc.pacote || '---') + '\n' +
          '⏰ *Data/Hora:* ' + agora + '\n' +
          '━━━━━━━━━━━━━━━━━━\n\n' +
          '😎 *NEXABOT concluiu a missão.* Boa navegação! 📶'
      });
      console.log(number, 'entrega confirmada pelo app', referencia);
      return res.end('ok');
    } catch (e) {
      console.log('erro entregue app', e.message);
      return res.end('erro: ' + e.message);
    }
  }
  if (url.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const s = sessions.get(number);
    if (s && s.connected) {
      if (!s.nome) {
        try {
          const creds = await ler(number, 'creds');
          if (creds?.me?.name) s.nome = creds.me.name;
          else if (creds?.me?.verifiedName) s.nome = creds.me.verifiedName;
          if (!s.numeroReal && creds?.me?.id) s.numeroReal = creds.me.id.split(':')[0].split('@')[0].replace(/\D/g, '');
        } catch {}
      }
      const estado = pausados.has(number) ? 'pausado' : 'conectado';
      return res.end(estado + '\n' + (s.nome || '') + '\n' + (s.numeroReal || number));
    }
    return res.end('desconectado');
  }
  if (url.pathname === '/qr') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    if (number.length < 10) return res.end('Número inválido');
    const s = await startSession(number);
    if (s.connected) return res.end('conectado');
    for (let i = 0; i < 30 && !s.qr && !s.connected; i++) await new Promise(r => setTimeout(r, 1000));
    if (s.connected) return res.end('conectado');
    return res.end(s.qr || 'espera');
  }
  if (url.pathname === '/desconectar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const s = sessions.get(number);
    pausados.delete(number);
    sessions.delete(number);
    try { if (s && s.sock) await s.sock.logout(); } catch {}
    try { await colecao.deleteMany({ _id: { $regex: '^' + number + ':' } }); } catch {}
    try { await colecao.deleteOne({ _id: 'pausado:' + number }); } catch {}
    console.log(number, 'bot desconectado');
    return res.end('desconectado');
  }
  if (url.pathname === '/pausar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    pausados.add(number);
    try { await colecao.updateOne({ _id: 'pausado:' + number }, { $set: { value: '1' } }, { upsert: true }); } catch {}
    console.log(number, 'bot pausado');
    return res.end('pausado');
  }
  if (url.pathname === '/ligar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    pausados.delete(number);
    try { await colecao.deleteOne({ _id: 'pausado:' + number }); } catch {}
    if (number.length >= 10) startSession(number);
    console.log(number, 'bot ligado');
    return res.end('ligado');
  }
  if (url.pathname === '/pairing') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    if (number.length < 10) return res.end('Número inválido');
    const s = await startSession(number);
    if (s.connected) return res.end('conectado');
    if (s.pairingCode && Date.now() - s.pairingAt < 120000) return res.end(s.pairingCode);
    for (let i = 0; i < 30 && !s.qrReady && !s.connected; i++) await new Promise(r => setTimeout(r, 1000));
    if (s.connected) return res.end('conectado');
    if (!s.qrReady) return res.end('espera');
    try {
      s.pairingCode = await s.sock.requestPairingCode(number);
      s.pairingAt = Date.now();
      console.log(number, 'codigo gerado');
      return res.end(s.pairingCode);
    } catch (e) { return res.end('Erro: ' + e.message); }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(port, async () => {
  console.log('Servidor na porta ' + port);
  await ligarMongo();
  const paus = await colecao.find({ _id: { $regex: '^pausado:' } }).toArray();
  for (const doc of paus) pausados.add(doc._id.split(':')[1]);
  const docs = await colecao.find({ _id: { $regex: ':creds$' } }).toArray();
  for (const doc of docs) {
    try {
      const creds = JSON.parse(doc.value, BufferJSON.reviver);
      if (creds.registered) startSession(doc._id.split(':')[0]);
    } catch {}
  }
});process.on('unhandledRejection', e => console.log('Erro ignorado:', e?.message || e));
process.on('uncaughtException', e => console.log('Erro ignorado:', e?.message || e));
const http = require('http');
const pino = require('pino');
const { MongoClient } = require('mongodb');
const { default: makeWASocket, DisconnectReason, fetchLatestBaileysVersion, Browsers, BufferJSON, initAuthCreds, proto } = require('@whiskeysockets/baileys');
const { handleCommand } = require('./commands');

const port = process.env.PORT || 3000;
const sessions = new Map();
const seen = new Set();
const pausados = new Set();
let colecao = null;
let banco = null;

async function ligarMongo() {
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  banco = client.db('nexabot');
  colecao = banco.collection('sessoes');
  console.log('Mongo ligado ✔️');
}

async function ler(number, key) {
  const doc = await colecao.findOne({ _id: number + ':' + key });
  return doc ? JSON.parse(doc.value, BufferJSON.reviver) : null;
}
async function gravar(number, key, data) {
  await colecao.updateOne(
    { _id: number + ':' + key },
    { $set: { value: JSON.stringify(data, BufferJSON.replacer) } },
    { upsert: true }
  );
}
async function apagar(number, key) {
  await colecao.deleteOne({ _id: number + ':' + key });
}

async function useMongoAuthState(number) {
  const creds = (await ler(number, 'creds')) || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          await Promise.all(ids.map(async id => {
            let value = await ler(number, type + '-' + id);
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }));
          return data;
        },
        set: async (data) => {
          const tarefas = [];
          for (const type in data) {
            for (const id in data[type]) {
              const value = data[type][id];
              const key = type + '-' + id;
              tarefas.push(value ? gravar(number, key, value) : apagar(number, key));
            }
          }
          await Promise.all(tarefas);
        }
      }
    },
    saveCreds: () => gravar(number, 'creds', creds)
  };
}

function capturarNome(s, sock, state) {
  const nome = sock?.user?.name || sock?.user?.verifiedName || state?.creds?.me?.name || state?.creds?.me?.verifiedName || '';
  if (nome) s.nome = nome;
  const numero = (sock?.user?.id || state?.creds?.me?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
  if (numero) s.numeroReal = numero;
  return s.nome;
}

async function startSession(number) {
  if (sessions.has(number)) return sessions.get(number);
  const s = { number, sock: null, connected: false, qrReady: false, qr: null, pairingCode: null, pairingAt: 0, starting: true, nome: '', numeroReal: '' };
  sessions.set(number, s);
  try {
    const { state, saveCreds } = await useMongoAuthState(number);
    capturarNome(s, null, state);
    const { version } = await fetchLatestBaileysVersion();
    const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), printQRInTerminal: false, browser: Browsers.ubuntu('Chrome'), syncFullHistory: false });
    s.sock = sock;
    sock.ev.on('creds.update', u => {
      if (u?.me?.name) s.nome = u.me.name;
      if (u?.me?.verifiedName && !s.nome) s.nome = u.me.verifiedName;
      capturarNome(s, sock, state);
      saveCreds();
    });
    sock.ev.on('contacts.upsert', contactos => {
      for (const c of contactos) {
        const num = (c.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (num && num === s.numeroReal && (c.notify || c.name)) s.nome = c.notify || c.name;
      }
    });
    sock.ev.on('contacts.update', contactos => {
      for (const c of contactos) {
        const num = (c.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (num && num === s.numeroReal && (c.notify || c.name)) s.nome = c.notify || c.name;
      }
    });
    sock.ev.on('connection.update', async u => {
      if (u.qr) { s.qrReady = true; s.qr = u.qr; console.log(number, 'pronto para pairing'); }
      if (u.connection === 'open') {
        s.connected = true; s.starting = false; s.pairingCode = null; s.qr = null;
        capturarNome(s, sock, state);
        setTimeout(() => capturarNome(s, sock, state), 3000);
        setTimeout(() => capturarNome(s, sock, state), 10000);
        console.log(number, 'bot conectado', s.nome, s.numeroReal);
      }
      if (u.connection === 'close') {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        console.log(number, 'conexao fechada', code);
        s.connected = false; s.qrReady = false; s.qr = null; s.pairingCode = null; s.starting = false;
        sessions.delete(number);
        if (code === DisconnectReason.loggedOut) {
          await colecao.deleteMany({ _id: { $regex: '^' + number + ':' } });
        } else setTimeout(() => startSession(number), 5000);
      }
    });
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const msg of messages) {
        if (msg.key.fromMe && msg.pushName) s.nome = msg.pushName;
      }
      if (pausados.has(number)) return;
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
  const number = (url.searchParams.get('number') || '').replace(/\D/g, '');
  if (url.pathname === '/entregue') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    try {
      if ((url.searchParams.get('chave') || '') !== (process.env.APP_CHAVE || 'nexabot2026')) return res.end('chave errada');
      const referencia = (url.searchParams.get('referencia') || '').trim().toUpperCase();
      if (!referencia) return res.end('sem referencia');
      const s = sessions.get(number);
      if (!s || !s.connected || !s.sock) return res.end('bot desligado');
      const col = banco.collection('comprovantes');
      const doc = await col.findOne({ _id: { $regex: ':' + referencia + '$' } });
      if (!doc) return res.end('nao encontrado');
      if (doc.entregue) return res.end('ja entregue');
      const grupo = doc._id.split(':')[0];
      await col.updateOne({ _id: doc._id }, { $set: { entregue: true, entregueEm: new Date() } });
      const numeroCliente = String(doc.numeroCliente || doc.numero || '');
      const numeroCompleto = numeroCliente.startsWith('258') ? numeroCliente : '258' + numeroCliente;
      const agora = new Date().toLocaleString('pt-MZ', {
        timeZone: 'Africa/Maputo',
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
      await s.sock.sendMessage(grupo, {
        text: '✅ *ENTREGA CONCLUÍDA* 🇲🇿\n' +
          '━━━━━━━━━━━━━━━━━━\n' +
          '📢 *Referência:* ' + referencia + '\n' +
          '☎️ *Número:* ' + numeroCompleto + '\n' +
          '📦 *Pacote:* ' + (doc.pacote || '---') + '\n' +
          '⏰ *Data/Hora:* ' + agora + '\n' +
          '━━━━━━━━━━━━━━━━━━\n\n' +
          '😎 *NEXABOT concluiu a missão.* Boa navegação! 📶'
      });
      console.log(number, 'entrega confirmada pelo app', referencia);
      return res.end('ok');
    } catch (e) {
      console.log('erro entregue app', e.message);
      return res.end('erro: ' + e.message);
    }
  }
  if (url.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const s = sessions.get(number);
    if (s && s.connected) {
      if (!s.nome) {
        try {
          const creds = await ler(number, 'creds');
          if (creds?.me?.name) s.nome = creds.me.name;
          else if (creds?.me?.verifiedName) s.nome = creds.me.verifiedName;
          if (!s.numeroReal && creds?.me?.id) s.numeroReal = creds.me.id.split(':')[0].split('@')[0].replace(/\D/g, '');
        } catch {}
      }
      const estado = pausados.has(number) ? 'pausado' : 'conectado';
      return res.end(estado + '\n' + (s.nome || '') + '\n' + (s.numeroReal || number));
    }
    return res.end('desconectado');
  }
  if (url.pathname === '/qr') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    if (number.length < 10) return res.end('Número inválido');
    const s = await startSession(number);
    if (s.connected) return res.end('conectado');
    for (let i = 0; i < 30 && !s.qr && !s.connected; i++) await new Promise(r => setTimeout(r, 1000));
    if (s.connected) return res.end('conectado');
    return res.end(s.qr || 'espera');
  }
  if (url.pathname === '/desconectar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const s = sessions.get(number);
    pausados.delete(number);
    sessions.delete(number);
    try { if (s && s.sock) await s.sock.logout(); } catch {}
    try { await colecao.deleteMany({ _id: { $regex: '^' + number + ':' } }); } catch {}
    try { await colecao.deleteOne({ _id: 'pausado:' + number }); } catch {}
    console.log(number, 'bot desconectado');
    return res.end('desconectado');
  }
  if (url.pathname === '/pausar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    pausados.add(number);
    try { await colecao.updateOne({ _id: 'pausado:' + number }, { $set: { value: '1' } }, { upsert: true }); } catch {}
    console.log(number, 'bot pausado');
    return res.end('pausado');
  }
  if (url.pathname === '/ligar') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    pausados.delete(number);
    try { await colecao.deleteOne({ _id: 'pausado:' + number }); } catch {}
    if (number.length >= 10) startSession(number);
    console.log(number, 'bot ligado');
    return res.end('ligado');
  }
  if (url.pathname === '/pairing') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    if (number.length < 10) return res.end('Número inválido');
    const s = await startSession(number);
    if (s.connected) return res.end('conectado');
    if (s.pairingCode && Date.now() - s.pairingAt < 120000) return res.end(s.pairingCode);
    for (let i = 0; i < 30 && !s.qrReady && !s.connected; i++) await new Promise(r => setTimeout(r, 1000));
    if (s.connected) return res.end('conectado');
    if (!s.qrReady) return res.end('espera');
    try {
      s.pairingCode = await s.sock.requestPairingCode(number);
      s.pairingAt = Date.now();
      console.log(number, 'codigo gerado');
      return res.end(s.pairingCode);
    } catch (e) { return res.end('Erro: ' + e.message); }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(port, async () => {
  console.log('Servidor na porta ' + port);
  await ligarMongo();
  const paus = await colecao.find({ _id: { $regex: '^pausado:' } }).toArray();
  for (const doc of paus) pausados.add(doc._id.split(':')[1]);
  const docs = await colecao.find({ _id: { $regex: ':creds$' } }).toArray();
  for (const doc of docs) {
    try {
      const creds = JSON.parse(doc.value, BufferJSON.reviver);
      if (creds.registered) startSession(doc._id.split(':')[0]);
    } catch {}
  }
});
