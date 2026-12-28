const { MongoClient } = require('mongodb');

let colecao = null;
async function rankCol() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('rank');
  return colecao;
}

function numeroDe(jid) {
  return (jid || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}

async function adicionarMegas(grupo, numero, megas) {
  const col = await rankCol();
  await col.updateOne(
    { _id: grupo + ':' + numero },
    { $set: { grupo, numero }, $inc: { megas } },
    { upsert: true }
  );
}

async function rank(sock, msg) {
  const from = msg.key.remoteJid;
  const eu = numeroDe(msg.key.participantAlt || msg.key.participant || from);
  const col = await rankCol();
  const lista = await col.find({ grupo: from }).sort({ megas: -1 }).toArray();

  if (!lista.length) {
    await sock.sendMessage(from, { text: '🏆 *RANK*\n\nAinda ninguém acumulou megas aqui.\nO teu total: *0 MB*' }, { quoted: msg });
    return;
  }

  const posicao = lista.findIndex((u) => u.numero === eu);
  const meu = posicao >= 0 ? lista[posicao] : null;
  const top = lista.slice(0, 10).map((u, i) =>
    `${i + 1}. @${u.numero} — *${u.megas} MB*`
  ).join('\n');
  const mencoes = lista.slice(0, 10).map((u) => u.numero + '@s.whatsapp.net');

  const texto =
    '🏆 *RANK DE MEGAS*\n\n' + top +
    '\n\n👤 Tu: *' + (meu ? meu.megas : 0) + ' MB*' +
    (meu ? ' | Posição: *' + (posicao + 1) + 'º*' : ' | Ainda sem posição');

  await sock.sendMessage(from, { text: texto, mentions: mencoes }, { quoted: msg });
}

module.exports = { rank, adicionarMegas };
