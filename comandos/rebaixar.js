function numeroDe(jid) {
  return (jid || '').split(':')[0].split('@')[0];
}

async function rebaixar(sock, msg) {
  const from = msg.key.remoteJid;
  const contexto = msg.message?.extendedTextMessage?.contextInfo || {};
  const alvoJid = contexto.mentionedJid?.[0] || contexto.participant;
  if (!alvoJid) {
    await sock.sendMessage(from, { text: '⚠️ Marca a pessoa ou responde à mensagem dela.\nExemplo: .rebaixar @pessoa' }, { quoted: msg });
    return;
  }
  const metadata = await sock.groupMetadata(from);
  const numeros = [alvoJid].map(numeroDe);
  const alvo = (metadata.participants || []).find((p) => {
    const ids = [p.id, p.jid, p.phoneNumber, p.lid].filter(Boolean).map(numeroDe);
    return ids.some((id) => numeros.includes(id));
  });
  if (!alvo) {
    await sock.sendMessage(from, { text: '⚠️ Não encontrei essa pessoa no grupo.' }, { quoted: msg });
    return;
  }
  if (alvo.admin === 'superadmin') {
    await sock.sendMessage(from, { text: '⚠️ Não posso rebaixar o dono do grupo.' }, { quoted: msg });
    return;
  }
  if (alvo.admin !== 'admin') {
    await sock.sendMessage(from, { text: 'ℹ️ Essa pessoa já não é administradora.' }, { quoted: msg });
    return;
  }
  await sock.groupParticipantsUpdate(from, [alvo.id], 'demote');
  await sock.sendMessage(from, { text: '⬇️ Administrador rebaixado a membro.' }, { quoted: msg });
}

module.exports = rebaixar;
