function numeroDe(jid) {
  return (jid || '').split(':')[0].split('@')[0];
}

async function promover(sock, msg) {
  const from = msg.key.remoteJid;
  const contexto = msg.message?.extendedTextMessage?.contextInfo || {};
  const alvoJid = contexto.mentionedJid?.[0] || contexto.participant;
  if (!alvoJid) {
    await sock.sendMessage(from, { text: '⚠️ Marca a pessoa ou responde à mensagem dela.\nExemplo: .promover @pessoa' }, { quoted: msg });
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
  if (alvo.admin === 'admin' || alvo.admin === 'superadmin') {
    await sock.sendMessage(from, { text: 'ℹ️ Essa pessoa já é administradora.' }, { quoted: msg });
    return;
  }
  await sock.groupParticipantsUpdate(from, [alvo.id], 'promote');
  await sock.sendMessage(from, { text: '⭐ Membro promovido a administrador.' }, { quoted: msg });
}

module.exports = promover;
