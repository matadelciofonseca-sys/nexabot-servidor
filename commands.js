const tabela = require('./tabela');
const pagamento = require('./pagamento');

const avisoAdm = `⚠️ *Atenção*
Para eu funcionar neste grupo, preciso de ser administrador.
Por favor, coloca-me como ADM do grupo. 🙏`;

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
    '';

  const cmd = text.trim().toLowerCase().split(/\s+/)[0];
  const comandos = ['tabela', 'pagamento', '.ping', '.fechar', '.abrir', '.ban', '.debug'];
  if (!comandos.includes(cmd)) return;

  const ehGrupo = from.endsWith('@g.us');

  if (cmd === '.debug' && ehGrupo) {
    const lista = await participantes(sock, from);
    const texto =
      'BOT: ' + JSON.stringify(sock.user) + '\n' +
      'EU: ' + JSON.stringify(msg.key) + '\n\n' +
      lista.map((p) => JSON.stringify(p)).join('\n');
    await sock.sendMessage(from, { text: texto }, { quoted: msg });
    return;
  }

  const comandoAdm = ['.fechar', '.abrir', '.ban'].includes(cmd);

  if (comandoAdm && !ehGrupo) {
    await sock.sendMessage(from, { text: '⚠️ Esse comando só funciona em grupo.' }, { quoted: msg });
    return;
  }

  if (ehGrupo) {
    const lista = await participantes(sock, from);
    if (!ehAdmNaLista(lista, [sock.user.id, sock.user.lid])) {
      await sock.sendMessage(from, { text: avisoAdm }, { quoted: msg });
      return;
    }
    if (comandoAdm) {
      const remetente = [msg.key.participant, msg.key.participantAlt].filter(Boolean);
      if (!ehAdmNaLista(lista, remetente) && !msg.key.fromMe) {
        await sock.sendMessage(from, { text: '⚠️ Só administradores podem usar esse comando.' }, { quoted: msg });
        return;
      }
    }
  }

  if (cmd === '.ping') {
    await sock.sendMessage(from, { text: '🏓 Pong! NexaBot online ✔️' }, { quoted: msg });
  } else if (cmd === 'tabela') {
    await sock.sendMessage(from, { text: tabela }, { quoted: msg });
  } else if (cmd === 'pagamento') {
    await sock.sendMessage(from, { text: pagamento }, { quoted: msg });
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
}

module.exports = { handleCommand };
