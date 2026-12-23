const { MongoClient } = require('mongodb');

let colecao = null;
async function comprovantes() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('comprovantes');
  return colecao;
}

async function entregue(sock, msg, text) {
  const from = msg.key.remoteJid;
  const referencia = (text.trim().split(/\s+/)[1] || '').toUpperCase();
  if (!referencia) {
    await sock.sendMessage(from, { text: '⚠️ Escreve assim:\n.entregue DLL7H3ASZH' }, { quoted: msg });
    return;
  }

  const col = await comprovantes();
  const doc = await col.findOne({ _id: from + ':' + referencia });
  if (!doc) {
    await sock.sendMessage(from, { text: '⚠️ Não encontrei pagamento confirmado com a referência ' + referencia + ' neste grupo.' }, { quoted: msg });
    return;
  }
  if (doc.entregue) {
    await sock.sendMessage(from, { text: 'ℹ️ Essa entrega já foi marcada como concluída.' }, { quoted: msg });
    return;
  }

  await col.updateOne({ _id: doc._id }, { $set: { entregue: true, entregueEm: new Date() } });

  const numero = doc.numeroCliente || doc.numero;
  const numeroCompleto = numero.startsWith('258') ? numero : '258' + numero;
  const agora = new Date().toLocaleString('pt-MZ', {
    timeZone: 'Africa/Maputo',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });

  await sock.sendMessage(from, {
    text: '✅ *ENTREGA CONCLUÍDA* 🇲🇿\n' +
      '━━━━━━━━━━━━━━━━━━\n' +
      '📢 *Referência:* ' + referencia + '\n' +
      '☎️ *Número:* ' + numeroCompleto + '\n' +
      '📦 *Pacote:* ' + (doc.pacote || '---') + '\n' +
      '⏰ *Data/Hora:* ' + agora + '\n' +
      '━━━━━━━━━━━━━━━━━━\n\n' +
      '😎 *NEXABOT concluiu a missão.* Boa navegação! 📶'
  }, { quoted: msg });
}

module.exports = entregue;
