const { MongoClient } = require('mongodb');
const { obterRecebedores } = require('./comandos/recebedor');
const { obterTabela } = require('./comandos/settabela');
const tabelaPadrao = require('./tabela');

let banco = null;
async function ligar() {
  if (banco) return banco;
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  banco = client.db('nexabot');
  return banco;
}
async function comprovantes() {
  return (await ligar()).collection('comprovantes');
}
async function ehSemanal(sock) {
  try {
    const bot = (sock.user?.id || '').split(':')[0].split('@')[0];
    const config = await (await ligar()).collection('config').findOne({ _id: bot });
    return config?.plano === 'semanal';
  } catch {
    return false;
  }
}

function normalizarNome(nome) {
  return (nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z ]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function nomeBate(detectado, esperado) {
  const a = normalizarNome(detectado).split(' ').filter(Boolean);
  const b = normalizarNome(esperado).split(' ').filter(Boolean);
  if (!a.length || !b.length) return false;
  const comuns = b.filter((p) => a.includes(p));
  return comuns.length >= Math.min(2, b.length);
}

function analisar(texto) {
  const t = texto.replace(/\s+/g, ' ').trim();

  let m = t.match(/ID da transa[cç][aã]o\s+([A-Za-z0-9.]+)\.?\s+Transferiste\s+([\d.,]+)\s*MT\s+para\s+(?:a\s+)?conta\s+(?:258)?(8\d{8}),?\s*nome:\s*(.+?)\s+[aà]s\s/i);
  if (m) {
    return { tipo: 'emola', id: m[1], valor: m[2], numero: m[3], nome: m[4].trim() };
  }

  m = t.match(/Confirmado\s+([A-Za-z0-9]+)\.?\s+Transferiste\s+([\d.,]+)\s*MT.*?para\s+(?:258)?(8\d{8})\s*-\s*(.+?)\s+aos\s/i);
  if (m) {
    return { tipo: 'mpesa', id: m[1], valor: m[2], numero: m[3], nome: m[4].trim() };
  }

  return null;
}

function pacoteDaTabela(textoTabela, valorPago) {
  const valor = parseFloat(String(valorPago).replace(',', '.'));
  const regex = /(\d+(?:[.,]\d+)?)\s*MT\s*➠\s*(\d+)\s*MB/gi;
  let m;
  while ((m = regex.exec(textoTabela || '')) !== null) {
    const preco = parseFloat(m[1].replace(',', '.'));
    if (preco === valor) return m[2] + ' MB';
  }
  return null;
}

function numeroCliente(texto, numeroRecebedor) {
  const numeros = texto.match(/(?:258)?(8\d{8})\b/g) || [];
  const limpos = numeros.map((n) => n.replace(/^258/, ''));
  return limpos.find((n) => n !== numeroRecebedor) || null;
}

function mensagemProcessando(referencia, pacote, cliente, semanal) {
  return '✅ *PAGAMENTO CONFIRMADO!* 🇲🇿\n' +
    '━━━━━━━━━━━━━━━━━━\n' +
    '📢 *Referência:* ' + referencia + '\n' +
    '📦 *Pacote:* ' + pacote + '\n' +
    '📞 *Número:* 258' + cliente + '\n' +
    (semanal
      ? '⏳ *Aguardando o envio pelo administrador...*\n'
      : '🚀 *O pacote está a ser processado...*\n') +
    '⏱️ Por favor, aguarde!\n' +
    '━━━━━━━━━━━━━━━━━━\n' +
    '🤖 *NEXABOT-BOT*';
}

async function verificarNumeroSolto(sock, msg, text) {
  const m = (text || '').trim().match(/^(?:258)?(8\d{8})$/);
  if (!m) return false;

  const from = msg.key.remoteJid;
  const remetente = msg.key.participant || msg.key.remoteJid;
  const col = await comprovantes();
  const pendente = await col.findOne(
    { grupo: from, remetente, numeroCliente: null, entregue: false },
    { sort: { data: -1 } }
  );
  if (!pendente) return false;

  await col.updateOne({ _id: pendente._id }, { $set: { numeroCliente: m[1] } });
  await sock.sendMessage(from, {
    text: mensagemProcessando(pendente.transacao, pendente.pacote, m[1], await ehSemanal(sock))
  }, { quoted: msg });
  return true;
}

async function verificarComprovante(sock, msg, text) {
  if (await verificarNumeroSolto(sock, msg, text)) return true;

  const dados = analisar(text || '');
  if (!dados) return false;

  const from = msg.key.remoteJid;
  const r = await obterRecebedores(from);
  const esperado = dados.tipo === 'mpesa'
    ? (r.mpesa || { numero: '847916593', nome: 'Selestina Ernesto' })
    : (r.emola || { numero: '878611809', nome: 'Fonseca Mata' });

  const rotulo = dados.tipo === 'mpesa' ? 'M-Pesa' : 'e-Mola';

  if (dados.numero !== esperado.numero || !nomeBate(dados.nome, esperado.nome)) {
    await sock.sendMessage(from, {
      text: '❌ *Comprovativo não confirmado*\n\n' +
        'Detectei: ' + dados.nome + ' - ' + dados.numero + ' (' + rotulo + ')\n' +
        'Recebedor deste grupo: ' + esperado.nome + ' - ' + esperado.numero + '\n\n' +
        'Verifica se pagaste para o número certo do Pagamento.'
    }, { quoted: msg });
    return true;
  }

  const textoTabela = await obterTabela(from, tabelaPadrao);
  const pacote = pacoteDaTabela(textoTabela, dados.valor);
  if (!pacote) {
    await sock.sendMessage(from, {
      text: '⚠️ *Valor fora da tabela*\n\n' +
        'Valor pago: ' + dados.valor + 'MT\n' +
        '🧾 ID: ' + dados.id + '\n\n' +
        'Esse valor não está na tabela atual deste grupo. Fala com um administrador.'
    }, { quoted: msg });
    return true;
  }

  const col = await comprovantes();
  const chave = from + ':' + dados.id.toUpperCase();
  const jaUsado = await col.findOne({ _id: chave });
  if (jaUsado) {
    await sock.sendMessage(from, {
      text: '⚠️ *Comprovativo já usado*\n\nID: ' + dados.id + '\nEste comprovativo já foi confirmado antes neste grupo.'
    }, { quoted: msg });
    return true;
  }

  const cliente = numeroCliente(text, esperado.numero);

  await col.insertOne({
    _id: chave,
    grupo: from,
    bot: (sock.user?.id || '').split(':')[0].split('@')[0],
    tipo: dados.tipo,
    manual: false,
    transacao: dados.id,
    valor: dados.valor,
    pacote,
    numero: dados.numero,
    nome: dados.nome,
    numeroCliente: cliente,
    remetente: msg.key.participant || msg.key.remoteJid,
    entregue: false,
    data: new Date()
  });

  if (cliente) {
    await sock.sendMessage(from, {
      text: mensagemProcessando(dados.id, pacote, cliente, await ehSemanal(sock))
    }, { quoted: msg });
  } else {
    await sock.sendMessage(from, {
      text: '✅ *PAGAMENTO CONFIRMADO!* 🇲🇿\n' +
        '━━━━━━━━━━━━━━━━━━\n' +
        '📢 *Referência:* ' + dados.id + '\n' +
        '📦 *Pacote:* ' + pacote + '\n' +
        '━━━━━━━━━━━━━━━━━━\n' +
        '⚠️ Falta o número que vai receber os megas.\n' +
        'Manda só o número aqui no grupo, exemplo: 847916593\n' +
        '🤖 *NEXABOT-BOT*'
    }, { quoted: msg });
  }
  return true;
}

module.exports = { verificarComprovante, analisar };
