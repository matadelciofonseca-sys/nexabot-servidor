const { MongoClient } = require('mongodb');

let colecao = null;
async function config() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('config');
  return colecao;
}

async function bot(sock, msg, text) {
  const from = msg.key.remoteJid;
  const partes = text.trim().toLowerCase().split(/\s+/);
  const col = await config();
  const doc = await col.findOne({ _id: from });

  if (partes[1] === 'ativar') {
    const dias = parseInt(partes[2]) || 30;
    const agora = Date.now();
    const fimAtual = doc?.assinaturaFim ? new Date(doc.assinaturaFim).getTime() : 0;
    const inicio = Math.max(agora, fimAtual);
    const novoFim = new Date(inicio + dias * 24 * 60 * 60 * 1000);
    await col.updateOne({ _id: from }, { $set: { assinaturaFim: novoFim } }, { upsert: true });
    await sock.sendMessage(from, { text: '✅ Assinatura ativada por +' + dias + ' dias.\n📅 Termina: ' + novoFim.toLocaleDateString('pt-MZ') }, { quoted: msg });
    return;
  }

  if (!doc?.assinaturaFim) {
    await sock.sendMessage(from, { text: '🤖 *NexaBot*\n\n❌ Sem assinatura ativa neste grupo.\nAtiva no app NexaBot.' }, { quoted: msg });
    return;
  }

  const fim = new Date(doc.assinaturaFim);
  const restanteMs = fim.getTime() - Date.now();
  const dias = Math.ceil(restanteMs / (24 * 60 * 60 * 1000));
  const vendas = doc.vendasOff ? '🔴 OFF' : '🟢 ON';

  await sock.sendMessage(from, {
    text: '🤖 *NexaBot*\n\n' +
      (dias > 0 ? '✅ Assinatura ativa' : '❌ Assinatura expirada') +
      '\n📅 Termina: ' + fim.toLocaleDateString('pt-MZ') +
      '\n⏳ Faltam: *' + Math.max(dias, 0) + ' dia(s)*' +
      '\n🛒 Vendas: ' + vendas
  }, { quoted: msg });
}

async function assinaturaAtiva(from) {
  try {
    const col = await config();
    const doc = await col.findOne({ _id: from });
    if (!doc?.assinaturaFim) return false;
    return new Date(doc.assinaturaFim).getTime() > Date.now();
  } catch {
    return false;
  }
}

module.exports = { bot, assinaturaAtiva };
