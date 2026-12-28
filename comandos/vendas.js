console.log('COMMANDS NOVO V10 A CARREGAR');
const fs = require('fs');
const path = require('path');
const tabela = require('./tabela');
const { obterTabela } = require('./comandos/settabela');
const { obterRecebedores } = require('./comandos/recebedor');
const { verificarComprovante } = require('./comprovante');
const { vendasEstaoOff } = require('./comandos/vendas');

const avisoAdm = `⚠️ *Atenção*
Para eu fazer isso neste grupo, preciso de ser administrador.
Por favor, coloca-me como ADM do grupo. 🙏`;

function extrairFuncao(modulo, nome) {
  if (typeof modulo === 'function') return modulo;
  if (!modulo || typeof modulo !== 'object') return null;
  const candidatos = [
    modulo[nome], modulo.execute, modulo.executar, modulo.run,
    modulo.handler, modulo.comando, modulo.funcao, modulo.default, modulo.main
  ];
  for (const c of candidatos) if (typeof c === 'function') return c;
  for (const chave of Object.keys(modulo)) {
    if (typeof modulo[chave] === 'function') return modulo[chave];
  }
  return null;
}

const comandosPasta = {};
try {
  const pasta = path.join(__dirname, 'comandos');
  for (const ficheiro of fs.readdirSync(pasta)) {
    if (!ficheiro.endsWith('.js')) continue;
    const nome = ficheiro.replace(/\.js$/, '').toLowerCase();
    try {
      const modulo = require(path.join(pasta, ficheiro));
      const funcao = extrairFuncao(modulo, nome);
      if (funcao) {
        comandosPasta['.' + nome] = funcao;
        console.log('Comando carregado: .' + nome);
      } else {
        console.log('Comando ignorado (sem função):', ficheiro, typeof modulo, modulo && Object.keys(modulo));
      }
    } catch (e) {
      console.log('Erro a carregar comando', ficheiro, e.message);
    }
  }
} catch (e) {
  console.log('Erro a ler pasta comandos:', e.message);
}

if (comandosPasta['.recebedor']) {
  comandosPasta['.rec'] = comandosPasta['.recebedor'];
}
if (comandosPasta['.boas-vindas'] && !comandosPasta['.boasvindas']) {
  comandosPasta['.boasvindas'] = comandosPasta['.boas-vindas'];
}
console.log('Total comandos da pasta:', Object.keys(comandosPasta).length);

const comandosAdmPasta = ['.promover', '.rebaixar', '.apagar', '.settabela', '.entregue', '.r', '.vendas', '.boasvindas', '.boas-vindas'];

async function textoPagamento(from) {
  const r = await obterRecebedores(from);
  const mpNumero = r.mpesa?.numero || '847916593';
  const mpNome = r.mpesa?.nome || 'Selestina Ernesto';
  const emNumero = r.emola?.numero || '878611809';
  const emNome = r.emola?.nome || 'Fonseca Mata';
  return `╭─── 💳 *FORMAS DE PAGAMENTO* ───╮
│
├── 📱 *M-Pesa*
│   • Número: \`${mpNumero}\`
│   • Titular: ${mpNome}
│
├── 💳 *e-Mola*
│   • Número: \`${emNumero}\`
│   • Titular: ${emNome}
│
├── 📌 *Instruções*
│   Após pagar, envie o comprovativo e o
│   número que receberá o produto/serviço.
│
╰───────────────────────────────────╯`;
}

async function participantes(sock, groupId) {
  try {
    const metadata = await sock.groupMetadata(groupId);
    return metadata.participants || [];
  } catch (e) {
    return [];
  }
}

function numeroDe(jid) {
  return (jid || '').split(':')[0].split('@')[0];
}

function acharParticipante(lista, jids) {
  const numeros = jids.filter(Boolean).map(numeroDe);
  return lista.find((p) => {
    const ids = [p.id, p.jid, p.phoneNumber, p.lid].filter(Boolean).map(numeroDe);
    return ids.some((id) => numeros.includes(id));
  });
}

function ehAdmNaLista(lista, jids) {
  const participante = acharParticipante(lista, jids);
  return participante?.admin === 'admin' || participante?.admin === 'superadmin';
}

async function handleCommand(sock, msg) {
  const from = msg.key.remoteJid;
  if (!from || from === 'status@broadcast') return;

  const text =
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    msg.message?.imageMessage?.caption ||
    msg.message?.videoMessage?.caption ||
    '';

  if (!msg.key.fromMe && await verificarComprovante(sock, msg, text)) return;

  const partes = text.trim().split(/\s+/);
  const cmd = (partes[0] || '').toLowerCase();
  const args = partes.slice(1);
  const comandos = ['tabela', 'pagamento', '.ping', '.fechar', '.abrir', '.ban', '.debug', '.comandos'];
  const daPasta = comandosPasta[cmd];
  if (!comandos.includes(cmd) && !daPasta) return;

  const ehGrupo = from.endsWith('@g.us');

  if (cmd === '.comandos') {
    const lista = Object.keys(comandosPasta).sort();
    await sock.sendMessage(from, {
      text: lista.length
        ? 'Comandos da pasta carregados (' + lista.length + '):\n' + lista.join('\n')
        : 'Nenhum comando da pasta foi carregado.'
    }, { quoted: msg });
    return;
  }

  if (cmd === '.debug' && ehGrupo) {
    const lista = await participantes(sock, from);
    const texto =
      'BOT: ' + JSON.stringify(sock.user) + '\n' +
      'EU: ' + JSON.stringify(msg.key) + '\n\n' +
      lista.map((p) => JSON.stringify(p)).join('\n');
    await sock.sendMessage(from, { text: texto }, { quoted: msg });
    return;
  }

  const mudarRecebedor = ['.recebedor', '.rec'].includes(cmd) && args.length > 0;
  const comandoAdm =
    ['.fechar', '.abrir', '.ban'].includes(cmd) ||
    comandosAdmPasta.includes(cmd) ||
    mudarRecebedor;

  if (comandoAdm && !ehGrupo) {
    await sock.sendMessage(from, { text: '⚠️ Esse comando só funciona em grupo.' }, { quoted: msg });
    return;
  }

  if (ehGrupo && comandoAdm && !msg.key.fromMe) {
    const lista = await participantes(sock, from);
    const remetente = [msg.key.participant, msg.key.participantAlt].filter(Boolean);
    if (!ehAdmNaLista(lista, remetente)) {
      await sock.sendMessage(from, { text: '⚠️ Só administradores podem usar esse comando.' }, { quoted: msg });
      return;
    }
  }

  try {
    if (['tabela', 'pagamento'].includes(cmd) && await vendasEstaoOff(from)) {
      await sock.sendMessage(from, { text: '🔴 *Vendas fechadas de momento.*\nVolta daqui a pouco, obrigado pela paciência. 🙏' }, { quoted: msg });
    } else if (daPasta && !['.ping', '.ban'].includes(cmd)) {
      await daPasta(sock, msg, text, args);
    } else if (cmd === '.ping') {
      await sock.sendMessage(from, { text: '🏓 Pong! NexaBot online ✔️' }, { quoted: msg });
    } else if (cmd === 'tabela') {
      const textoTabela = await obterTabela(from, tabela);
      await sock.sendMessage(from, { text: textoTabela }, { quoted: msg });
    } else if (cmd === 'pagamento') {
      await sock.sendMessage(from, { text: await textoPagamento(from) }, { quoted: msg });
    } else if (cmd === '.fechar') {
      await sock.groupSettingUpdate(from, 'announcement');
      await sock.sendMessage(from, { text: '🔒 Grupo fechado. Só administradores podem enviar mensagens.' }, { quoted: msg });
    } else if (cmd === '.abrir') {
      await sock.groupSettingUpdate(from, 'not_announcement');
      await sock.sendMessage(from, { text: '🔓 Grupo aberto. Todos podem enviar mensagens.' }, { quoted: msg });
    } else if (cmd === '.ban') {
      const contexto = msg.message?.extendedTextMessage?.contextInfo || {};
      const alvoJid = contexto.mentionedJid?.[0] || contexto.participant;
      if (!alvoJid) {
        await sock.sendMessage(from, { text: '⚠️ Marca a pessoa ou responde à mensagem dela.\nExemplo: .ban @pessoa' }, { quoted: msg });
        return;
      }
      const lista = await participantes(sock, from);
      const alvo = acharParticipante(lista, [alvoJid]);
      if (!alvo) {
        await sock.sendMessage(from, { text: '⚠️ Não encontrei essa pessoa no grupo.' }, { quoted: msg });
        return;
      }
      if (alvo.admin === 'admin' || alvo.admin === 'superadmin') {
        await sock.sendMessage(from, { text: '⚠️ Não posso remover um administrador.' }, { quoted: msg });
        return;
      }
      await sock.groupParticipantsUpdate(from, [alvo.id], 'remove');
      await sock.sendMessage(from, { text: '🚫 Membro removido do grupo.' }, { quoted: msg });
    }
  } catch (e) {
    console.log('Erro comando', cmd, e);
    const semPermissao = /not-authorized|forbidden|401|403/i.test(e.message || '');
    await sock.sendMessage(from, {
      text: semPermissao && comandoAdm ? avisoAdm : '⚠️ Erro no comando ' + cmd + ': ' + e.message
    }, { quoted: msg });
  }
}

module.exports = { handleCommand };
