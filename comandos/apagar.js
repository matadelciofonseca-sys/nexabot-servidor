async function apagar(sock, msg) {
  const from = msg.key.remoteJid;
  const contexto = msg.message?.extendedTextMessage?.contextInfo || {};
  if (!contexto.stanzaId) {
    await sock.sendMessage(from, { text: '⚠️ Responde à mensagem que queres apagar e escreve .apagar' }, { quoted: msg });
    return;
  }
  const chaveAlvo = {
    remoteJid: from,
    id: contexto.stanzaId,
    participant: contexto.participant,
    fromMe: false
  };
  await sock.sendMessage(from, { delete: chaveAlvo });
  await sock.sendMessage(from, { react: { text: '🗑️', key: msg.key } });
}

module.exports = apagar;
