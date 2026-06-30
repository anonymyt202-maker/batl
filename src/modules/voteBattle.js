const { Markup } = require('telegraf');
const { BOT_USERNAME } = require('../config');
const { battles, users, settings, saveBattles, saveUsers } = require('../db');
const {
  generateId, getUser, bumpActivity, isMemberOf, checkRequiredChannels,
  isChannelAdminOf, botIsAdminOf, requireCaptchaThen, parseGmt5DateTime, formatGmt5
} = require('../helpers');
const { setState, getState, clearState } = require('../state');
const { mainMenu, cancelMenu } = require('../keyboards');

function getVotesForParticipant(battle, username) {
  return Object.values(battle.votes).filter(v => v.username.toLowerCase() === username.toLowerCase()).length;
}

function getBattlesByOwner(ownerId) {
  return Object.values(battles).filter(b => b.owner === ownerId);
}

async function getBattlesVisibleToUser(bot, userId) {
  const personal = Object.values(battles).filter(b => b.owner === userId);
  const autoCreated = Object.values(battles).filter(b => b.owner === 0);

  if (autoCreated.length === 0) return personal;

  const { filterChatsWhereUserIsAdmin } = require('../helpers');
  const adminChatIds = await filterChatsWhereUserIsAdmin(bot, userId, autoCreated.map(b => b.chatId));
  const visibleAuto = autoCreated.filter(b => adminChatIds.has(String(b.chatId)));

  return [...personal, ...visibleAuto];
}

function buildBattlePost(battle) {
  const tpl = settings.boshlaTemplate;

  // Sovrin: belgilanmagan yoki standart bo'lsa "Hozircha sir🤫"
  const prizeText = (battle.text && battle.text.trim() && battle.text.trim() !== 'Battle boshlandi!')
    ? battle.text.trim()
    : 'Hozircha sir🤫';

  const sorted = battle.participants
    .map(u => ({ username: u, count: getVotesForParticipant(battle, u) }))
    .sort((a, b) => b.count - a.count);

  let text = `${tpl.header}\n\n`;
  text += `❗️Konkurs shartlari shu kanalga obuna bo'lish va do'stlaringiz sizga ovoz berishini so'rashdan iborat.\n`;
  text += ` Agar kanalga qo'shilib ovoz berib chiqib ketsa ovozi avto atmen boladi⛔️\n\n`;
  text += `🎁Konkursga qo'yilgan yutuqlar ${prizeText}\n\n`;

  if (battle.target) text += `🎯 <b>Maqsad:</b> ${battle.target} ta ovoz\n`;
  if (battle.endAt)  text += `⏰ <b>Tugash vaqti:</b> ${formatGmt5(battle.endAt)}\n`;
  if (battle.target || battle.endAt) text += '\n';

  text += `📈 <b>Reyting:</b>\n\n`;

  if (sorted.length === 0) {
    text += `Hali ishtirokchilar yo'q\n`;
  } else {
    sorted.forEach((p, i) => {
      const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
      text += `${medal} @${p.username} — ${p.count} 📦\n`;
    });
  }

  text += `\n➕ Konkursga qo'shilish uchun quyidagi tugmani bosing👇`;

  if (tpl.footer) text += `\n\n${tpl.footer}`;
  return text;
}

function buildBattleKeyboard(battle) {
  const sorted = battle.participants
    .map(u => ({ username: u, count: getVotesForParticipant(battle, u) }))
    .sort((a, b) => b.count - a.count);

  const buttons = [];

  // Ishtirokchilar — ko'k (primary)
  sorted.forEach(p => {
    buttons.push([{
      text: `@${p.username} — ${p.count} 📦`,
      url: `https://t.me/${BOT_USERNAME}?start=vote-${battle.battleId}-${p.username}`,
      style: 'primary'
    }]);
  });

  // Qatnashish — yashil (success)
  buttons.push([{
    text: '➕ QATNASHISH',
    url: `https://t.me/${BOT_USERNAME}?start=join-${battle.battleId}`,
    style: 'success'
  }]);

  // Natijalar — qizil (danger)
  buttons.push([{
    text: '📊 NATIJALAR',
    url: `https://t.me/${BOT_USERNAME}?start=results-${battle.battleId}`,
    style: 'danger'
  }]);

  return Markup.inlineKeyboard(buttons);
}

async function updateBattlePost(bot, battle) {
  if (!battle.messageId || !battle.chatId) return;
  try {
    await bot.telegram.editMessageText(
      battle.chatId, battle.messageId, null,
      buildBattlePost(battle),
      { parse_mode: 'HTML', reply_markup: buildBattleKeyboard(battle).reply_markup }
    );
  } catch (e) {
    console.log('[BOSHLA] post edit xato:', e.message);
  }
}

async function declareWinner(bot, battle, winnerUsername) {
  battle.active = false;
  battle.finishedAt = Date.now();
  battle.winner = winnerUsername;
  saveBattles();

  const winnerEntry = Object.values(users).find(
    u => u.username && u.username.toLowerCase() === winnerUsername.toLowerCase()
  );
  if (winnerEntry) {
    users[String(winnerEntry.id)].wins = (winnerEntry.wins || 0) + 1;
    saveUsers();
  }

  battle.participants.forEach(uname => {
    if (uname.toLowerCase() !== winnerUsername.toLowerCase()) {
      const loser = Object.values(users).find(
        u => u.username && u.username.toLowerCase() === uname.toLowerCase()
      );
      if (loser) { users[String(loser.id)].loses = (loser.loses || 0) + 1; saveUsers(); }
    }
  });

  const prizeText = (battle.text && battle.text.trim() && battle.text.trim() !== 'Battle boshlandi!')
    ? battle.text.trim()
    : 'Hozircha sir🤫';

  try {
    await bot.telegram.sendMessage(
      battle.chatId,
      `🏆 <b>BATTLE TUGADI</b>\n\n🥇 <b>G'olib:</b> @${winnerUsername}\n\n🎉 <b>Tabriklaymiz!</b>\n🎁 Sovrin: ${prizeText}`,
      { parse_mode: 'HTML' }
    );
  } catch (e) { console.log('[BOSHLA] g\'olib e\'loni xato:', e.message); }

  if (battle.owner) {
    try {
      await bot.telegram.sendMessage(
        battle.owner,
        `🏆 Battleingiz tugadi!\n\n🥇 G'olib: @${winnerUsername}\n🎁 Sovrin: ${prizeText}`,
        { parse_mode: 'HTML' }
      );
    } catch (e) {}
  }
}

async function stopBattleNoWinner(bot, battle, reasonText) {
  battle.active = false;
  battle.finishedAt = Date.now();
  saveBattles();
  try {
    await bot.telegram.sendMessage(battle.chatId, reasonText, { parse_mode: 'HTML' });
  } catch (e) {}
}

function parseBoshlaHashtag(rawText) {
  const targetMatch = rawText.match(/#soni\s+(\d+)/i);
  const timeMatch   = rawText.match(/#vaqt\s+(\d{2}\.\d{2}\.\d{2}\s+\d{1,2}:\d{2})/i);

  let endAt = null;
  if (timeMatch) {
    endAt = parseGmt5DateTime(timeMatch[1]);
  }

  const body = rawText
    .replace(/^#boshla\s*/i, '')
    .replace(/#soni\s+\d+/i, '')
    .replace(/#vaqt\s+\d{2}\.\d{2}\.\d{2}\s+\d{1,2}:\d{2}/i, '')
    .trim(); // Bo'sh qolsa "" — buildBattlePost "Hozircha sir🤫" ko'rsatadi

  return {
    body,
    target: targetMatch ? Math.max(1, parseInt(targetMatch[1], 10)) : 0,
    endAt
  };
}

async function autoCreateBoshlaBattle(bot, chatId, channelUsername, rawText) {
  if (!(await botIsAdminOf(bot, chatId))) return;

  const { body, target, endAt } = parseBoshlaHashtag(rawText);

  const battleId = generateId();
  const battle = {
    battleId, owner: 0, channel: channelUsername, chatId,
    text: body, target: target || 0, endAt: endAt || null,
    active: true, participants: [], votes: {},
    messageId: null, createdAt: Date.now()
  };
  battles[battleId] = battle;
  saveBattles();

  try {
    const msg = await bot.telegram.sendMessage(
      chatId, buildBattlePost(battle),
      { parse_mode: 'HTML', reply_markup: buildBattleKeyboard(battle).reply_markup }
    );
    battle.messageId = msg.message_id;
    saveBattles();
  } catch (e) {
    console.log('[AUTO-BOSHLA] xato:', e.message);
    delete battles[battleId];
    saveBattles();
  }
}

// ============================================================
//                   VOTE / JOIN / RESULTS (botda)
// ============================================================
async function handleVote(bot, ctx, battleId, targetUsername) {
  const voter = getUser(ctx);
  if (voter.banned) return ctx.reply('🚫 Siz ban qilingansiz.');

  const voterUsername = ctx.from.username;
  if (!voterUsername) return ctx.reply('❌ Avval Telegram sozlamalaridan username o\'rnating, keyin qaytadan urinib ko\'ring.');

  const battle = battles[battleId];
  if (!battle || !battle.active) return ctx.reply('❌ Aktiv battle topilmadi yoki battle tugagan.');

  if (voterUsername.toLowerCase() === targetUsername.toLowerCase()) {
    return ctx.reply('❌ O\'zingizga ovoz bera olmaysiz.');
  }

  const exists = battle.participants.some(p => p.toLowerCase() === targetUsername.toLowerCase());
  if (!exists) return ctx.reply('❌ Bu ishtirokchi battleda yo\'q.');

  const voterId = String(ctx.from.id);

  if (battle.votes[voterId]) {
    const prev = battle.votes[voterId].username;
    if (prev.toLowerCase() === targetUsername.toLowerCase()) {
      return ctx.reply(`❌ Siz allaqachon @${targetUsername}ga ovoz bergansiz.`);
    }
    return ctx.reply(`❌ Siz bu battleda allaqachon @${prev}ga ovoz bergansiz.\nBir battleda faqat bitta odamga ovoz beriladi.`);
  }

  const inBattleChannel = await isMemberOf(bot, ctx.from.id, battle.channel);
  if (!inBattleChannel) {
    const channelLink = `https://t.me/${battle.channel.replace('@', '')}`;
    return ctx.reply(
      `❌ Ovoz berish uchun avval ${battle.channel} kanaliga obuna bo'ling, so'ng qaytadan urinib ko'ring!`,
      Markup.inlineKeyboard([[Markup.button.url(`📢 ${battle.channel} ga obuna bo'lish`, channelLink)]])
    );
  }

  const reqOk = await checkRequiredChannels(bot, ctx.from.id);
  if (!reqOk) {
    const buttons = settings.requiredChannels.map(ch => [
      Markup.button.url(`📢 ${ch}`, `https://t.me/${ch.replace('@', '')}`)
    ]);
    return ctx.reply('❌ Majburiy kanallarga obuna bo\'ling, so\'ng qaytadan urinib ko\'ring:', Markup.inlineKeyboard(buttons));
  }

  if (settings.captchaOnVote) {
    return requireCaptchaThen(ctx, cancelMenu, async () => finalizeVote(bot, ctx, battle, targetUsername));
  }
  return finalizeVote(bot, ctx, battle, targetUsername);
}

async function finalizeVote(bot, ctx, battle, targetUsername) {
  const voterId = String(ctx.from.id);
  battle.votes[voterId] = { username: targetUsername, votedAt: Date.now() };
  users[voterId].votes = (users[voterId].votes || 0) + 1;
  saveBattles();
  saveUsers();
  bumpActivity(voterId, 1);

  await ctx.reply(`✅ @${targetUsername}ga ovoz berdingiz! 📦`, mainMenu());
  await updateBattlePost(bot, battle);

  if (battle.target > 0) {
    const count = getVotesForParticipant(battle, targetUsername);
    if (count >= battle.target) {
      await declareWinner(bot, battle, targetUsername);
    }
  }
}

async function handleJoin(bot, ctx, battleId) {
  const user = getUser(ctx);
  if (user.banned) return ctx.reply('🚫 Siz ban qilingansiz.');

  const username = ctx.from.username;
  if (!username) return ctx.reply('❌ Avval Telegram sozlamalaridan username o\'rnating, keyin qaytadan urinib ko\'ring.');

  const battle = battles[battleId];
  if (!battle) return ctx.reply('❌ Battle topilmadi.');
  if (!battle.active) return ctx.reply('❌ Bu battle tugagan.');

  const inBattleChannel = await isMemberOf(bot, ctx.from.id, battle.channel);
  if (!inBattleChannel) {
    const channelLink = `https://t.me/${battle.channel.replace('@', '')}`;
    return ctx.reply(
      `❌ Battlega qo'shilish uchun avval ${battle.channel} kanaliga obuna bo'ling, so'ng qaytadan urinib ko'ring!`,
      Markup.inlineKeyboard([[Markup.button.url(`📢 ${battle.channel} ga obuna bo'lish`, channelLink)]])
    );
  }

  const reqOk = await checkRequiredChannels(bot, ctx.from.id);
  if (!reqOk) {
    const buttons = settings.requiredChannels.map(ch => [
      Markup.button.url(`📢 ${ch}`, `https://t.me/${ch.replace('@', '')}`)
    ]);
    return ctx.reply('❌ Majburiy kanallarga obuna bo\'ling, so\'ng qaytadan urinib ko\'ring:', Markup.inlineKeyboard(buttons));
  }

  if (battle.participants.some(p => p.toLowerCase() === username.toLowerCase())) {
    const voteLink = `https://t.me/${BOT_USERNAME}?start=vote-${battle.battleId}-${username}`;
    return ctx.reply(
      `✅ Siz allaqachon bu battledasiz!\n\n🔗 Sizning ovoz havolangiz:\n${voteLink}`,
      { disable_web_page_preview: true }
    );
  }

  if (settings.captchaOnJoin) {
    return requireCaptchaThen(ctx, cancelMenu, async () => finalizeJoin(bot, ctx, battle));
  }
  return finalizeJoin(bot, ctx, battle);
}

async function finalizeJoin(bot, ctx, battle) {
  const username = ctx.from.username;
  battle.participants.push(username);
  const uid = String(ctx.from.id);
  users[uid].joinedBattles = (users[uid].joinedBattles || 0) + 1;
  saveBattles();
  saveUsers();
  bumpActivity(uid, 2);

  const voteLink = `https://t.me/${BOT_USERNAME}?start=vote-${battle.battleId}-${username}`;
  await ctx.reply(
    `✅ <b>Battlega muvaffaqiyatli qo'shildingiz!</b>\n\n` +
    `🔗 <b>Sizning ovoz havolangiz:</b>\n${voteLink}\n\n` +
    `📨 Havolani do'stlaringizga yuboring va ovoz yig'ing! 📦`,
    { parse_mode: 'HTML', disable_web_page_preview: true }
  );
  await updateBattlePost(bot, battle);
}

async function handleResults(ctx, battleId) {
  const battle = battles[battleId];
  if (!battle) return ctx.reply('❌ Battle topilmadi.');

  const sorted = battle.participants
    .map(u => ({ username: u, count: getVotesForParticipant(battle, u) }))
    .sort((a, b) => b.count - a.count);

  const prizeText = (battle.text && battle.text.trim() && battle.text.trim() !== 'Battle boshlandi!')
    ? battle.text.trim()
    : 'Hozircha sir🤫';

  let text = `📊 <b>Battle Natijalari</b>\n\n`;
  text += `🎁 Sovrin: ${prizeText}\n`;
  if (battle.target) text += `🎯 Maqsad: ${battle.target} ovoz\n`;
  if (battle.endAt)  text += `⏰ Tugash vaqti: ${formatGmt5(battle.endAt)}\n`;
  text += `📌 Holat: ${battle.active ? '🟢 Aktiv' : '🔴 Tugagan'}\n\n`;
  text += `📈 <b>Reyting:</b>\n\n`;

  if (sorted.length === 0) {
    text += 'Hali ishtirokchilar yo\'q.';
  } else {
    sorted.forEach((p, i) => {
      const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
      text += `${medal} @${p.username} — ${p.count} 📦\n`;
    });
  }
  await ctx.reply(text, { parse_mode: 'HTML' });
}

// ============================================================
//     "MENING OVOZ BATTLELARIM" MENYUSI
// ============================================================
function battleListButtons(myBattles) {
  const active   = myBattles.filter(b =>  b.active);
  const finished = myBattles.filter(b => !b.active);
  const buttons  = [];

  active.forEach(b => {
    const v = Object.keys(b.votes).length;
    const label = b.target ? `${v}/${b.target}` : `${v} ovoz`;
    buttons.push([Markup.button.callback(`🟢 ${b.text.substring(0, 20)} (${label})`, `bm_${b.battleId}`)]);
  });
  finished.slice(0, 8).forEach(b => {
    buttons.push([Markup.button.callback(`🔴 ${b.text.substring(0, 20)}`, `bi_${b.battleId}`)]);
  });

  return { active, finished, buttons };
}

async function showMyBattlesMenu(bot, ctx) {
  const myBattles = await getBattlesVisibleToUser(bot, ctx.from.id);
  if (myBattles.length === 0) {
    return ctx.reply(
      '📋 Sizda hali ovoz battle yo\'q.\n\nShaxsiy battle yaratish uchun "🏆 Battle yaratish"ni bosing, yoki admin bo\'lgan kanalingizda <code>#boshla</code> yozing.',
      { parse_mode: 'HTML', ...mainMenu() }
    );
  }

  const { active, finished, buttons } = battleListButtons(myBattles);
  await ctx.reply(
    `📋 <b>Mening ovoz battlelarim</b>\n\n🟢 Aktiv: ${active.length}\n🔴 Tugagan: ${finished.length}`,
    { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) }
  );
}

async function canManageBattle(bot, ctx, battle) {
  if (!battle) return false;
  if (battle.owner === ctx.from.id) return true;
  if (battle.owner === 0) return await isChannelAdminOf(bot, ctx.from.id, battle.chatId);
  return false;
}

function buildBattleManagePanel(battle) {
  const v = Object.keys(battle.votes).length;
  const prizeText = (battle.text && battle.text.trim() && battle.text.trim() !== 'Battle boshlandi!')
    ? battle.text.trim()
    : 'Hozircha sir🤫';
  let text = `📋 <b>Battle Boshqaruvi</b>\n\n🎁 ${prizeText}\n`;
  if (battle.target) text += `🎯 Maqsad: ${battle.target}\n`;
  if (battle.endAt)  text += `⏰ Tugash: ${formatGmt5(battle.endAt)}\n`;
  text += `👥 Ishtirokchilar: ${battle.participants.length}\n📦 Ovozlar: ${v}\n📢 ${battle.channel}\n📌 ${battle.active ? '🟢 Aktiv' : '🔴 Tugagan'}`;

  const rows = [
    [Markup.button.callback('👥 Ishtirokchilar', `bp_${battle.battleId}`)],
    [Markup.button.callback('🗳 Ovoz berganlar', `bv_${battle.battleId}`)],
    [Markup.button.callback('📊 Natijalar', `bi_${battle.battleId}`)]
  ];
  if (battle.active) {
    rows.push([Markup.button.callback('🎯 Maqsadni o\'zgartirish', `bc_${battle.battleId}`)]);
    rows.push([Markup.button.callback('🔴 Battle stop', `bs_${battle.battleId}`)]);
  }
  rows.push([Markup.button.callback('🔄 Yangilash', `bm_${battle.battleId}`)]);
  rows.push([Markup.button.callback('◀️ Orqaga', 'back_battles')]);

  return { text, keyboard: Markup.inlineKeyboard(rows) };
}

function registerVoteBattleHandlers(bot) {
  bot.hears('🏆 Battle yaratish', async (ctx) => {
    const user = getUser(ctx);
    if (user.banned) return ctx.reply('🚫 Siz ban qilingansiz.');
    setState(ctx.from.id, { step: 'battle_text' });
    await ctx.reply(
      `🏆 <b>Battle yaratish</b>\n\n📝 Sovrin matnini kiriting (yoki bo'sh qoldirish uchun "-" yozing):\n\nMisol:\n• 🥇 Top 1 ga gift\n• 🎁 100 Stars\n• 🏆 Premium 1 oy`,
      { parse_mode: 'HTML', ...cancelMenu() }
    );
  });

  bot.hears('📋 Mening ovoz battlelarim', async (ctx) => {
    const user = getUser(ctx);
    if (user.banned) return ctx.reply('🚫 Siz ban qilingansiz.');
    return showMyBattlesMenu(bot, ctx);
  });

  bot.action(/^bm_(.+)$/, async (ctx) => {
    const battle = battles[ctx.match[1]];
    if (!(await canManageBattle(bot, ctx, battle))) return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery();
    const { text, keyboard } = buildBattleManagePanel(battle);
    try { await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard.reply_markup }); }
    catch (e) { await ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard.reply_markup }); }
  });

  bot.action(/^bp_(.+)$/, async (ctx) => {
    const battle = battles[ctx.match[1]];
    if (!(await canManageBattle(bot, ctx, battle))) return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery();
    let text = `👥 <b>Ishtirokchilar</b> (${battle.participants.length})\n\n`;
    text += battle.participants.length
      ? battle.participants.map((u, i) => `${i + 1}. @${u}`).join('\n')
      : 'Hali ishtirokchilar yo\'q.';
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', `bm_${battle.battleId}`)]]).reply_markup });
  });

  bot.action(/^bv_(.+)$/, async (ctx) => {
    const battle = battles[ctx.match[1]];
    if (!(await canManageBattle(bot, ctx, battle))) return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery();
    const entries = Object.entries(battle.votes);
    let text = `🗳 <b>Ovoz berganlar</b> (${entries.length})\n\n`;
    if (entries.length === 0) {
      text += 'Hali hech kim ovoz bermagan.';
    } else {
      text += entries.map(([uid, v]) => {
        const u = users[uid];
        const voterName = u && u.username ? '@' + u.username : `ID:${uid}`;
        return `${voterName} → @${v.username}`;
      }).join('\n');
    }
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', `bm_${battle.battleId}`)]]).reply_markup });
  });

  bot.action(/^bi_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const battle = battles[ctx.match[1]];
    if (!battle) return;

    const sorted = battle.participants
      .map(u => ({ username: u, count: getVotesForParticipant(battle, u) }))
      .sort((a, b) => b.count - a.count);

    const prizeText = (battle.text && battle.text.trim() && battle.text.trim() !== 'Battle boshlandi!')
      ? battle.text.trim()
      : 'Hozircha sir🤫';

    let text = `📊 <b>Natijalar</b>\n\n🎁 ${prizeText}\n`;
    if (battle.target) text += `🎯 Maqsad: ${battle.target}\n`;
    text += `\n📈 <b>Reyting:</b>\n\n`;
    if (sorted.length === 0) { text += 'Hali ishtirokchilar yo\'q.'; }
    else { sorted.forEach((p, i) => { const m = i===0?'🥇':i===1?'🥈':i===2?'🥉':`${i+1}.`; text += `${m} @${p.username} — ${p.count} 📦\n`; }); }

    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', `bm_${battle.battleId}`)]]).reply_markup });
  });

  bot.action(/^bc_(.+)$/, async (ctx) => {
    const battle = battles[ctx.match[1]];
    if (!(await canManageBattle(bot, ctx, battle))) return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'change_target', battleId: battle.battleId });
    await ctx.reply(`🎯 Yangi maqsad sonini kiriting (hozir: ${battle.target || 'belgilanmagan'}):`, cancelMenu());
  });

  bot.action(/^bs_(.+)$/, async (ctx) => {
    const battle = battles[ctx.match[1]];
    if (!(await canManageBattle(bot, ctx, battle))) return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
    battle.active = false;
    battle.finishedAt = Date.now();
    saveBattles();
    await ctx.answerCbQuery('⛔ Battle to\'xtatildi.');
    const prizeText = (battle.text && battle.text.trim() && battle.text.trim() !== 'Battle boshlandi!')
      ? battle.text.trim()
      : 'Hozircha sir🤫';
    try { await bot.telegram.sendMessage(battle.chatId, `⛔ <b>Battle to'xtatildi</b>\n\n🎁 Sovrin: ${prizeText}`, { parse_mode: 'HTML' }); } catch (e) {}
    try { await ctx.editMessageText('⛔ Battle to\'xtatildi.', { reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', 'back_battles')]]).reply_markup }); } catch (e) {}
  });

  bot.action('back_battles', async (ctx) => {
    await ctx.answerCbQuery();
    const myBattles = await getBattlesVisibleToUser(bot, ctx.from.id);
    const { active, finished, buttons } = battleListButtons(myBattles);
    try {
      await ctx.editMessageText(
        `📋 <b>Mening ovoz battlelarim</b>\n\n🟢 Aktiv: ${active.length}\n🔴 Tugagan: ${finished.length}`,
        { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard(buttons).reply_markup }
      );
    } catch (e) {}
  });

  bot.command('stopboshla', async (ctx) => {
    const active = Object.values(battles).filter(b => b.active && b.owner === 0);
    if (active.length === 0) return ctx.reply('🏆 Aktiv avto-#boshla battle topilmadi.');
    const buttons = active.slice(0, 10).map(b => [
      Markup.button.callback(`🏆 ${b.channel} (${b.participants.length} ishtirokchi)`, `boshlastop_${b.battleId}`)
    ]);
    await ctx.reply('🏆 To\'xtatish uchun battlani tanlang:', Markup.inlineKeyboard(buttons));
  });

  bot.action(/^boshlastop_(.+)$/, async (ctx) => {
    const battle = battles[ctx.match[1]];
    if (!battle) return ctx.answerCbQuery('❌ Topilmadi.', { show_alert: true });
    const ok = await isChannelAdminOf(bot, ctx.from.id, battle.chatId);
    if (!ok) return ctx.answerCbQuery('🚫 Faqat kanal admini to\'xtata oladi.', { show_alert: true });
    battle.active = false;
    battle.finishedAt = Date.now();
    saveBattles();
    await ctx.answerCbQuery('⛔ To\'xtatildi.');
    const prizeText = (battle.text && battle.text.trim() && battle.text.trim() !== 'Battle boshlandi!')
      ? battle.text.trim()
      : 'Hozircha sir🤫';
    try { await bot.telegram.sendMessage(battle.chatId, `⛔ <b>Battle to'xtatildi</b>\n\n🎁 Sovrin: ${prizeText}`, { parse_mode: 'HTML' }); } catch (e) {}
    try { await ctx.editMessageText('✅ Battle to\'xtatildi.'); } catch (e) {}
  });
}

module.exports = {
  buildBattlePost, buildBattleKeyboard, updateBattlePost,
  declareWinner, stopBattleNoWinner, autoCreateBoshlaBattle,
  handleVote, finalizeVote, handleJoin, finalizeJoin, handleResults,
  getBattlesByOwner, getBattlesVisibleToUser, getVotesForParticipant,
  registerVoteBattleHandlers
};
