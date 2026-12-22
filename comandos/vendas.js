const { MongoClient } = require('mongodb');

let colecao = null;
async function config() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('config');
  return colecao;
}

async function vendas(sock, msg, text) {
  const from = msg.key.remoteJid;
  const opcao = text.trim().toLowerCase().split(/\s+/)[1];
  const col = await config();

  if (opcao === 'off') {
    await col.updateOne({ _id: from }, { $set: { vendasOff: true } }, { upsert: true });
    await sock.sendMessage(from, { text: '🔴 *Vendas fechadas.*\nQuem pedir tabela ou pagamento vai ser avisado.' }, { quoted: msg });
  } else if (opcao === 'on') {
    await col.updateOne({ _id: from }, { $set: { vendasOff: false } }, { upsert: true });
    await sock.sendMessage(from, { text: '🟢 *Vendas abertas!*\nJá podem pedir tabela e pagamento.' }, { quoted: msg });
  } else {
    const doc = await col.findOne({ _id: from });
    const estado = doc?.vendasOff ? '🔴 OFF (fechadas)' : '🟢 ON (abertas)';
    await sock.sendMessage(from, { text: '🛒 Vendas: *' + estado + '*\nUsa .vendas on ou .vendas off' }, { quoted: msg });
  }
}

async function vendasEstaoOff(from) {
  try {
    const col = await config();
    const doc = await col.findOne({ _id: from });
    return !!doc?.vendasOff;
  } catch {
    return false;
  }
}

module.exports = { vendas, vendasEstaoOff };
