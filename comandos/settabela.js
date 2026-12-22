const { MongoClient } = require('mongodb');

let colecao = null;
async function config() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('config');
  return colecao;
}

async function settabela(sock, msg, text) {
  const from = msg.key.remoteJid;
  const nova = text.trim().slice('.settabela'.length).trim();
  if (!nova) {
    await sock.sendMessage(from, { text: '⚠️ Manda assim:\n.settabela\n[coloca a tabela nova embaixo]' }, { quoted: msg });
    return;
  }
  const col = await config();
  await col.updateOne({ _id: from }, { $set: { tabela: nova } }, { upsert: true });
  await sock.sendMessage(from, { text: '✅ Tabela atualizada neste grupo.' }, { quoted: msg });
}

async function obterTabela(from, padrao) {
  try {
    const col = await config();
    const doc = await col.findOne({ _id: from });
    return doc?.tabela || padrao;
  } catch {
    return padrao;
  }
}

module.exports = { settabela, obterTabela };
