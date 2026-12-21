const tabela = require('./tabela');
const pagamento = require('./pagamento');

const avisoAdm = `⚠️ *Atenção*
Para eu funcionar neste grupo, preciso de ser administrador.
Por favor, coloca-me como ADM do grupo. 🙏`;

async function botEhAdm(sock, groupId) {
  try {
    const metadata = await sock.groupMetadata(groupId);
    const botNumber = sock.user.id.split(':')[0].split('@')[0];
    const participante = metadata.participants.find((p) => {
      const numero = p.id.split(':')[0].split('@')[0];
      return numero === botNumber;
    });
    return participante?.admin === 'admin' || participante?.admin === 'superadmin';
  } catch (e) {
    return false;
  }
}

async function handleCommand(sock, msg) {
  const from = msg.key.remoteJid;
  if (!from || from === 'status@broadcast') return;

  const text =
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    '';

  const cmd = text.trim().toLowerCase();
  const comandos = ['tabela', 'pagamento', '.ping'];
  if (!comandos.includes(cmd)) return;

  const ehGrupo = from.endsWith('@g.us');
  if (ehGrupo) {
    const adm = await botEhAdm(sock, from);
    if (!adm) {
      await sock.sendMessage(from, { text: avisoAdm }, { quoted: msg });
      return;
    }
  }

  if (cmd === '.ping') {
    await sock.sendMessage(from, { text: '🏓 Pong! NexaBot online ✔️' }, { quoted: msg });
  } else if (cmd === 'tabela') {
    await sock.sendMessage(from, { text: tabela }, { quoted: msg });
  } else if (cmd === 'pagamento') {
    await sock.sendMessage(from, { text: pagamento }, { quoted: msg });
  }
}

module.exports = { handleCommand };
