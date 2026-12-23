const { MongoClient } = require('mongodb');

let colecao = null;
async function config() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('config');
  return colecao;
}

async function recebedor(sock, msg, text) {
  const from = msg.key.remoteJid;
  const col = await config();
  const limpo = text.replace(/^\.(recebedor|rec)\b/i, '').trim();

  if (!limpo) {
    const doc = await col.findOne({ _id: from });
    const mp = doc?.recebedorMpesa;
    const em = doc?.recebedorEmola;
    await sock.sendMessage(from, {
      text: '💳 *RECEBEDOR*\n\n📱 M-Pesa: ' + (mp ? mp.nome + ' - ' + mp.numero : 'não definido') +
        '\n💳 e-Mola: ' + (em ? em.nome + ' - ' + em.numero : 'não definido') +
        '\n\nMudar:\n.recebedor mpesa Nome 84xxxxxxx\n.recebedor emola Nome 87xxxxxxx'
    }, { quoted: msg });
    return;
  }

  const tipo = /e-?mola/i.test(limpo) ? 'emola' : /m-?pesa|mpessa/i.test(limpo) ? 'mpesa' : null;
  const numeroMatch = limpo.match(/(\+?258)?\s*(8\d{8})\b/);
  const numero = numeroMatch ? numeroMatch[2] : '';
  const nome = limpo
    .replace(/e-?mola:?/i, '').replace(/m-?pesa:?|mpessa:?/i, '')
    .replace(/n[uú]mero:?/i, '').replace(numeroMatch ? numeroMatch[0] : '', '')
    .replace(/\s+/g, ' ').trim();

  if (!tipo || !numero || !nome) {
    await sock.sendMessage(from, { text: '⚠️ Escreve assim:\n.recebedor mpesa Selestina Ernesto 847916593' }, { quoted: msg });
    return;
  }

  const campo = tipo === 'mpesa' ? 'recebedorMpesa' : 'recebedorEmola';
  await col.updateOne({ _id: from }, { $set: { [campo]: { numero, nome } } }, { upsert: true });
  await sock.sendMessage(from, { text: '✅ Recebedor ' + (tipo === 'mpesa' ? 'M-Pesa' : 'e-Mola') + ' atualizado:\n' + nome + ' - ' + numero }, { quoted: msg });
}

async function obterRecebedores(from) {
  try {
    const col = await config();
    const doc = await col.findOne({ _id: from });
    return {
      mpesa: doc?.recebedorMpesa || null,
      emola: doc?.recebedorEmola || null
    };
  } catch {
    return { mpesa: null, emola: null };
  }
}

module.exports = { recebedor, obterRecebedores };
