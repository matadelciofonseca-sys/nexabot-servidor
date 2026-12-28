const { MongoClient } = require('mongodb');

let colecao = null;
async function config() {
  if (colecao) return colecao;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  colecao = client.db('nexabot').collection('config');
  return colecao;
}

function candidatos(sock, from) {
  const dono = (sock?.user?.id || '').split(':')[0].split('@')[0];
  const lista = [from, dono];
  if (dono.startsWith('258')) lista.push(dono.slice(3));
  else if (dono) lista.push('258' + dono);
  return [...new Set(lista.filter(Boolean))];
}

async function acharDoc(col, sock, from) {
  for (const id of candidatos(sock, from)) {
    const doc = await col.findOne({ _id: id });
    if (doc?.assinaturaFim) return doc;
  }
  return null;
}

async function bot(sock, msg, text) {
  const from = msg.key.remoteJid;
  const partes = text.trim().toLowerCase().split(/\s+/);
  const col = await config();
  const doc = await acharDoc(col, sock, from);

  if (partes[1] === 'ativar') {
    if (!msg.key.fromMe) {
      await sock.sendMessage(from, { text: '⚠️ Só o dono do bot pode ativar.' }, { quoted: msg });
      return;
    }
    const dias = parseInt(partes[2]) || 30;
    const agora = Date.now();
    const fimAtual = doc?.assinaturaFim ? new Date(doc.assinaturaFim).getTime() : 0;
    const inicio = Math.max(agora, fimAtual);
    const novoFim = new Date(inicio + dias * 24 * 60 * 60 * 1000);
    const dono = (sock?.user?.id || '').split(':')[0].split('@')[0];
    const plano = dias >= 28 ? 'mensal' : dias >= 15 ? 'quinzenal' : 'semanal';
    await col.updateOne(
      { _id: dono },
      { $set: { assinaturaFim: novoFim, dias, plano, planoTexto: dias + ' dias' } },
      { upsert: true }
    );
    await sock.sendMessage(from, { text: '✅ Assinatura ativada por +' + dias + ' dias.\n📦 Plano: ' + plano + ' (' + dias + ' dias)' + (dias >= 15 ? '\n⚡ Entrega automática: ON' : '\n⚠️ Entrega automática: OFF (só a partir de 15 dias)') + '\n📅 Termina: ' + novoFim.toLocaleDateString('pt-MZ') }, { quoted: msg });
    return;
  }

  if (!doc?.assinaturaFim) {
    console.log('Sem assinatura. Procurei:', candidatos(sock, from));
    await sock.sendMessage(from, { text: '🤖 *NexaBot*\n\n❌ Sem assinatura ativa neste grupo.\nAtiva no app NexaBot.' }, { quoted: msg });
    return;
  }

  const fim = new Date(doc.assinaturaFim);
  const restanteMs = fim.getTime() - Date.now();
  const diasRestantes = Math.ceil(restanteMs / (24 * 60 * 60 * 1000));
  const diasPlano = Number(doc.dias || 0);
  const planoTexto = doc.planoTexto || (diasPlano ? diasPlano + ' dias' : doc.plano || '-');
  const automatico = diasPlano >= 15 && diasRestantes > 0;
  const vendas = doc.vendasOff ? '🔴 OFF' : '🟢 ON';

  await sock.sendMessage(from, {
    text: '🤖 *NexaBot*\n\n' +
      (diasRestantes > 0 ? '✅ Assinatura ativa' : '❌ Assinatura expirada') +
      '\n📦 Plano: *' + planoTexto + '*' +
      '\n⚡ Entrega automática: ' + (automatico ? '🟢 ON' : '🔴 OFF (só a partir de 15 dias)') +
      '\n📅 Termina: ' + fim.toLocaleDateString('pt-MZ') +
      '\n⏳ Faltam: *' + Math.max(diasRestantes, 0) + ' dia(s)*' +
      '\n🛒 Vendas: ' + vendas
  }, { quoted: msg });
}

async function assinaturaAtiva(from, sock) {
  try {
    const col = await config();
    const doc = await acharDoc(col, sock, from);
    if (!doc?.assinaturaFim) return false;
    return new Date(doc.assinaturaFim).getTime() > Date.now();
  } catch {
    return false;
  }
}

module.exports = { bot, assinaturaAtiva };
