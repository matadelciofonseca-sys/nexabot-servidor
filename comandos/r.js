const { MongoClient } = require('mongodb');

let colecao = null;
async function comprovantes() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('comprovantes');
  return colecao;
}

async function r(sock, msg, text, args) {
  const from = msg.key.remoteJid;
  const numero = (args[0] || '').replace(/\D/g, '').replace(/^258/, '');
  const megas = (args[1] || '').replace(/\D/g, '');
  if (!/^8\d{8}$/.test(numero) || !megas) {
    await sock.sendMessage(from, { text: '⚠️ Escreve assim:\n.r 858711718 400mb' }, { quoted: msg });
    return;
  }
  const referencia = 'R' + Date.now().toString(36).toUpperCase();
  const col = await comprovantes();
  await col.insertOne({
    _id: from + ':' + referencia,
    grupo: from,
    bot: (sock.user?.id || '').split(':')[0].split('@')[0],
    tipo: 'manual',
    manual: true,
    transacao: referencia,
    pacote: megas + ' MB',
    numeroCliente: numero,
    remetente: msg.key.participant || msg.key.remoteJid,
    entregue: false,
    data: new Date()
  });
  await sock.sendMessage(from, {
    text: '🚀 *ENVIO EM PROCESSAMENTO...*\n' +
      '━━━━━━━━━━━━━━━━━━\n' +
      '📞 *Número:* 258' + numero + '\n' +
      '📦 *Pacote:* ' + megas + ' MB\n' +
      '⏱️ Aguarde a confirmação...'
  }, { quoted: msg });
}

module.exports = r;
