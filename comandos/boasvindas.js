const { MongoClient } = require('mongodb');

let colecao = null;
async function config() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('config');
  return colecao;
}

function ligarEvento(sock) {
  if (!sock || sock.__boasvindasLigado) return;
  sock.__boasvindasLigado = true;
  sock.ev.on('group-participants.update', (update) => eventoParticipantes(sock, update));
  console.log('Boas-vindas: evento ligado');
}

async function boasvindas(sock, msg, text) {
  ligarEvento(sock);
  const from = msg.key.remoteJid;
  const opcao = text.trim().toLowerCase().split(/\s+/)[1];
  const col = await config();

  if (opcao === 'on') {
    await col.updateOne({ _id: from }, { $set: { boasvindas: true } }, { upsert: true });
    await sock.sendMessage(from, { text: '✅ Boas-vindas e adeus *ligados* neste grupo.' }, { quoted: msg });
  } else if (opcao === 'off') {
    await col.updateOne({ _id: from }, { $set: { boasvindas: false } }, { upsert: true });
    await sock.sendMessage(from, { text: '🔕 Boas-vindas e adeus *desligados* neste grupo.' }, { quoted: msg });
  } else {
    const doc = await col.findOne({ _id: from });
    const estado = doc?.boasvindas ? '✅ ON' : '🔕 OFF';
    await sock.sendMessage(from, { text: '👋 Boas-vindas: *' + estado + '*\nUsa .boasvindas on ou .boasvindas off' }, { quoted: msg });
  }
}

async function eventoParticipantes(sock, update) {
  try {
    const grupo = update.id;
    const col = await config();
    const doc = await col.findOne({ _id: grupo });
    if (!doc?.boasvindas) return;

    for (const participante of update.participants || []) {
      const jid = typeof participante === 'string' ? participante : (participante.id || participante.jid || participante.phoneNumber);
      if (!jid) continue;
      const numero = jid.split(':')[0].split('@')[0];

      if (update.action === 'add') {
        await sock.sendMessage(grupo, {
          text: '👋 *Bem-vindo(a)* @' + numero + '!\n\n📶 Escreve *tabela* para ver os pacotes\n💳 Escreve *pagamento* para ver como pagar\n🏆 Escreve *rank* para ver os teus megas',
          mentions: [jid]
        });
      } else if (update.action === 'remove') {
        await sock.sendMessage(grupo, {
          text: '👋 Adeus @' + numero + ', obrigado por teres estado connosco. Volta quando quiseres! 🙏',
          mentions: [jid]
        });
      }
    }
  } catch (e) {
    console.log('Erro boasvindas', e.message);
  }
}

module.exports = { boasvindas, eventoParticipantes, ligarEvento };
