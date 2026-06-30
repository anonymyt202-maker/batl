const { Markup } = require('telegraf');
const { BOT_USERNAME } = require('../config');
const { likebatls, settings, saveLikebatls } = require('../db');
const {
  generateId, getUser, bumpActivity, isMemberOf, checkRequiredChannels,
  isChannelAdminOf, botIsAdminOf, requireCaptchaThen, parseGmt5DateTime, formatGmt5
} = require('../helpers');
const { setState, getState, clearState } = require('../state');
const { mainMenu, cancelMenu } = require('../keyboards');

const DEFAULT_LIKEBATL_POINTS = { reaction: 1, stars: 5, comment: 2 };

// ── KANALDAGI "SOZLANMOQDA" E'LONI ──
function buildLikebatlAnnouncePost(lb) {
  return `🥊 <b>LIKE BATTLE!</b>\n\nKanal admini hozir battlani sozlamoqda. Tez orada qatnashish boshlanadi! ⏳`;
}

function buildLikebatlAnnounceKeyboard(lb) {
  return Markup.inlineKeyboard([
    [{ text: '🔵 Sozlash (faqat admin)', url: `https://t.me/${BOT_USERNAME}?start=lbsetup-${lb.battleId}`, style: 'primary' }]
  ]);
}

async function updateLikebatlAnnouncePost(bot, lb) {
  if (!lb.announceMessageId || !lb.chatId) return;
  try {
    await bot.telegram.editMessageText(
      lb.chatId, lb.announceMessageId, null,
      buildLikebatlAnnouncePost(lb),
      { parse_mode: 'HTML', reply_markup: buildLikebatlAnnounceKeyboard(lb).reply_markup }
    );
  } catch (e) { console.log('[LIKEBATL] announce edit xato:', e.message); }
}

// ── JONLI "QATNASHISH" POSTI ──
function buildLikebatlIntroPost(lb) {
  let text = `🏆 <b>LIKE BATTLE!</b>\n\n`;
  text += `Ball yig'ishni boshlang! Quyidagi tugmani bosib ishtirokchi bo'ling.\n\n`;
  text += `📌 <b>Ball tizimi:</b>\n`;
  text += `❤️ Reaksiya — ${lb.pointsPerReaction} ball\n`;
  text += `⭐ Stars — ${lb.pointsPerStars} ball\n`;
  text += `💬 Comment — ${lb.pointsPerComment} ball\n\n`;
  if (lb.endAt) text += `⏰ Tugash vaqti: ${formatGmt5(lb.endAt)}\n\n`;
  text += `👥 Ishtirokchilar: ${lb.participants.length}`;
  return text;
}

function buildLikebatlIntroKeyboard(lb) {
  return Markup.inlineKeyboard([
    [{ text: '🟢 Battlega qo\'shilish', url: `https://t.me/${BOT_USERNAME}?start=lbjoin-${lb.battleId}`, style: 'success' }]
  ]);
}

async function updateLikebatlIntroPost(bot, lb) {
  if (!lb.messageId || !lb.chatId) return;
  try {
    await bot.telegram.editMessageText(
      lb.chatId, lb.messageId, null,
      buildLikebatlIntroPost(lb),
      { parse_mode: 'HTML', reply_markup: buildLikebatlIntroKeyboard(lb).reply_markup }
    );
  } catch (e) { console.log('[LIKEBATL] intro edit xato:', e.message); }
}

// ── ISHTIROKCHI POSTI — pastida ❤️ va 💬 tugmalari ──
// 💬 Comment tugmasi URL deeplink — obuna va 1-marta tekshiruvi botda amalga oshiriladi
function buildParticipantPost(p) {
  let text = `1️⃣ <b>Ishtirokchi</b>\n\n`;
  text += `👤 ${p.name}\n\n`;
  text += `Ball yig'ishni boshlang!\n\n`;
  text += `❤️ Reaksiya — ${p.pointsPerReaction} ball (${p.reactions} ta)\n`;
  text += `⭐ Stars — ${p.pointsPerStars} ball (${p.stars} ta)\n`;
  text += `💬 Comment — ${p.pointsPerComment} ball (${p.comments} ta)\n\n`;
  text += `🏆 <b>Jami ball:</b> ${p.score}`;
  return text;
}

function buildParticipantKeyboard(lb, p) {
  return Markup.inlineKeyboard([
    [
      // ❤️ Reaksiya — callback (oddiy inline, kanalda ishlaydi)
      Markup.button.callback(`❤️ Reaksiya (${p.reactions})`, `lbreact_${lb.battleId}_${p.userId}`),
      // 💬 Comment — URL deeplink orqali (t.me/bot?start=koment-batlid-userid)
      {
        text: `💬 Comment (${p.comments})`,
        url: `https://t.me/${BOT_USERNAME}?start=koment-${lb.battleId}-${p.userId}`,
        style: 'primary'
      }
    ]
  ]);
}

async function updateParticipantPost(bot, lb, p) {
  if (!p.messageId || !lb.chatId) return;
  try {
    await bot.telegram.editMessageText(
      lb.chatId, p.messageId, null,
      buildParticipantPost({ ...p, pointsPerReaction: lb.pointsPerReaction, pointsPerStars: lb.pointsPerStars, pointsPerComment: lb.pointsPerComment }),
      { parse_mode: 'HTML', reply_markup: buildParticipantKeyboard(lb, p).reply_markup }
    );
  } catch (e) { console.log('[LIKEBATL] participant edit xato:', e.message); }
}

function recalcScore(p, lb) {
  p.score = (p.reactions * lb.pointsPerReaction) + (p.stars * lb.pointsPerStars) + (p.comments * lb.pointsPerComment);
}

function findParticipant(lb, userId) {
  return lb.participants.find(p => String(p.userId) === String(userId));
}

function findParticipantByMessage(lb, messageId) {
  return lb.participants.find(p => String(p.messageId) === String(messageId));
}

function isPaidReactionType(reaction) {
  if (!reaction) return false;
  const type = reaction.type || reaction._ || reaction.reaction?.type || reaction.reactionType?.type;
  return type === 'paid' || type === 'reactionPaid';
}

function getPaidReactionCountFromUpdate(update) {
  if (!update) return 0;

  // Bot API 7.8+ anonymous/aggregated reactions
  if (Array.isArray(update.reactions)) {
    const paid = update.reactions.find(r => isPaidReactionType(r.reaction || r));
    return paid ? Number(paid.total_count ?? paid.count ?? 0) : 0;
  }

  // Bot API message_reaction update (per-user)
  if (Array.isArray(update.new_reaction)) {
    return update.new_reaction.filter(isPaidReactionType).length;
  }

  return 0;
}

function getPaidReactionDelta(update, participant) {
  const currentCount = getPaidReactionCountFromUpdate(update);
  const previousCount = Number(participant.paidReactionCount || 0);
  return { currentCount, previousCount, delta: currentCount - previousCount };
}

// ── SOZLASH MENYUSI (botda, faqat kanal admini) ──
function buildLikebatlSetupMenu(lb) {
  let text = `⚙️ <b>#batl sozlamasi</b>\n\n📢 Kanal: ${lb.channel}\n\n`;
  text += `❤️ Reaksiya — <b>${lb.pointsPerReaction}</b> ball\n`;
  text += `⭐ Stars — <b>${lb.pointsPerStars}</b> ball\n`;
  text += `💬 Comment — <b>${lb.pointsPerComment}</b> ball\n\n`;
  text += lb.endAt ? `⏰ Tugash: ${formatGmt5(lb.endAt)}\n\n` : `⏰ Tugash: qo'lda to'xtatiladi\n\n`;
  text += `Ballarni kerak bo'lsa o'zgartiring, tayyor bo'lsa "🟢 Boshlash"ni bosing.`;
  return text;
}

function buildLikebatlSetupKeyboard(lb) {
  return Markup.inlineKeyboard([
    [Markup.button.callback(`❤️ Reaksiya: ${lb.pointsPerReaction}`, `lbset_reaction_${lb.battleId}`)],
    [Markup.button.callback(`⭐ Stars: ${lb.pointsPerStars}`, `lbset_stars_${lb.battleId}`)],
    [Markup.button.callback(`💬 Comment: ${lb.pointsPerComment}`, `lbset_comment_${lb.battleId}`)],
    [Markup.button.callback('🟢 Boshlash', `lbset_start_${lb.battleId}`)]
  ]);
}

async function autoCreateLikebatl(bot, chatId, channelUsername) {
  if (!(await botIsAdminOf(bot, chatId))) return;

  const alreadyPending = Object.values(likebatls).some(l => String(l.chatId) === String(chatId) && !l.setupDone);
  if (alreadyPending) return;

  const battleId = generateId();
  const lb = {
    battleId, owner: 0, channel: channelUsername, chatId,
    participants: [],
    pointsPerReaction: DEFAULT_LIKEBATL_POINTS.reaction,
    pointsPerStars: DEFAULT_LIKEBATL_POINTS.stars,
    pointsPerComment: DEFAULT_LIKEBATL_POINTS.comment,
    endAt: null,
    active: false, setupDone: false, createdAt: Date.now(),
    announceMessageId: null, messageId: null
  };
  likebatls[battleId] = lb;
  saveLikebatls();

  try {
    const msg = await bot.telegram.sendMessage(
      chatId, buildLikebatlAnnouncePost(lb),
      { parse_mode: 'HTML', reply_markup: buildLikebatlAnnounceKeyboard(lb).reply_markup }
    );
    lb.announceMessageId = msg.message_id;
    saveLikebatls();
  } catch (e) {
    console.log('[AUTO-BATL] xato:', e.message);
    delete likebatls[battleId];
    saveLikebatls();
  }
}

// ============================================================
//      SOZLASH (BOTDA, faqat kanal admini) — kanaldan kelganlar uchun
// ============================================================
async function handleLikebatlSetupEntry(bot, ctx, battleId) {
  const lb = likebatls[battleId];
  if (!lb) return ctx.reply('❌ Sozlama topilmadi.');
  if (lb.setupDone) return ctx.reply('✅ Bu battle allaqachon boshlangan.');

  const ok = await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
  if (!ok) return ctx.reply('🚫 Faqat kanal admini sozlay oladi.');

  await ctx.reply(buildLikebatlSetupMenu(lb), {
    parse_mode: 'HTML',
    reply_markup: buildLikebatlSetupKeyboard(lb).reply_markup
  });
}

async function handleLikebatlJoin(bot, ctx, battleId) {
  const lb = likebatls[battleId];
  if (!lb) return ctx.reply('❌ Battle topilmadi.');
  if (!lb.active) return ctx.reply('❌ Battle tugagan.');

  const user = getUser(ctx);
  if (user.banned) return ctx.reply('🚫 Siz ban qilingansiz.');

  const uid = ctx.from.id;
  if (lb.participants.some(p => p.userId === uid)) {
    return ctx.reply('✅ Siz allaqachon ishtirokchisiz!');
  }

  const inChannel = await isMemberOf(bot, uid, lb.channel);
  if (!inChannel) {
    const channelLink = `https://t.me/${lb.channel.replace('@', '')}`;
    return ctx.reply(
      `❌ Qatnashish uchun avval ${lb.channel} kanaliga obuna bo'ling, so'ng qaytadan urinib ko'ring!`,
      Markup.inlineKeyboard([[Markup.button.url(`📢 ${lb.channel} ga obuna bo'lish`, channelLink)]])
    );
  }

  const reqOk = await checkRequiredChannels(bot, uid);
  if (!reqOk) {
    const buttons = settings.requiredChannels.map(ch => [
      Markup.button.url(`📢 ${ch}`, `https://t.me/${ch.replace('@', '')}`)
    ]);
    return ctx.reply('❌ Majburiy kanallarga obuna bo\'ling, so\'ng qaytadan urinib ko\'ring:', Markup.inlineKeyboard(buttons));
  }

  if (settings.captchaOnJoin) {
    return requireCaptchaThen(ctx, cancelMenu, async () => finalizeLikebatlJoin(bot, ctx, lb));
  }
  return finalizeLikebatlJoin(bot, ctx, lb);
}

async function finalizeLikebatlJoin(bot, ctx, lb) {
  const uid = ctx.from.id;
  const name = ctx.from.username ? `@${ctx.from.username}` : (ctx.from.first_name || `ID:${uid}`);
  const participant = {
    userId: uid, name,
    reactions: 0, stars: 0, comments: 0, score: 0,
    paidReactionCount: 0,
    reactedUserIds: [], commentedUserIds: [],
    messageId: null
  };
  lb.participants.push(participant);
  saveLikebatls();
  bumpActivity(uid, 2);

  await ctx.reply('✅ Battlega muvaffaqiyatli qo\'shildingiz! Postingiz kanalga joylanadi.', mainMenu());

  try {
    const msg = await bot.telegram.sendMessage(
      lb.chatId,
      buildParticipantPost({ ...participant, pointsPerReaction: lb.pointsPerReaction, pointsPerStars: lb.pointsPerStars, pointsPerComment: lb.pointsPerComment }),
      { parse_mode: 'HTML', reply_markup: buildParticipantKeyboard(lb, participant).reply_markup }
    );
    participant.messageId = msg.message_id;
    saveLikebatls();
  } catch (e) { console.log('[LIKEBATL] ishtirokchi post xato:', e.message); }

  await updateLikebatlIntroPost(bot, lb);
}

// ============================================================
//   ❤️ REAKSIYA TUGMASI — kanal postida callback
//   Obuna bo'lmaganlar rad etiladi. 1 user = 1 marta.
// ============================================================
function registerReactionButtonHandler(bot) {
  bot.action(/^lbreact_([^_]+)_(\d+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb || !lb.active) return ctx.answerCbQuery('❌ Battle topilmadi yoki tugagan.', { show_alert: true });
    const p = findParticipant(lb, ctx.match[2]);
    if (!p) return ctx.answerCbQuery('❌ Ishtirokchi topilmadi.', { show_alert: true });

    const uid = ctx.from.id;

    const subscribed = await isMemberOf(bot, uid, lb.channel);
    if (!subscribed) {
      return ctx.answerCbQuery(`❌ Reaksiya berish uchun avval ${lb.channel} kanaliga obuna bo'ling!`, { show_alert: true });
    }

    if (!p.reactedUserIds) p.reactedUserIds = [];
    if (p.reactedUserIds.includes(uid)) {
      return ctx.answerCbQuery('✅ Siz allaqachon reaksiya bergansiz!', { show_alert: true });
    }

    p.reactedUserIds.push(uid);
    p.reactions += 1;
    recalcScore(p, lb);
    saveLikebatls();
    await updateParticipantPost(bot, lb, p);
    bumpActivity(uid, 1);

    await ctx.answerCbQuery('❤️ Reaksiya qo\'shildi!');
  });
}

// ============================================================
//   💬 COMMENT — URL deeplink orqali (t.me/bot?start=koment-batlid-userid)
//   Foydalanuvchi botga o'tadi, obuna tekshiriladi, keyin matn yozadi.
// ============================================================

// Deep link handler: index.js dan chaqiriladi
async function handleCommentDeepLink(bot, ctx, payload) {
  // payload: batlid-userid
  const dashIdx = payload.indexOf('-');
  if (dashIdx === -1) return ctx.reply('❌ Noto\'g\'ri havola.');
  const battleId = payload.slice(0, dashIdx);
  const participantId = payload.slice(dashIdx + 1);

  const lb = likebatls[battleId];
  if (!lb || !lb.active) return ctx.reply('❌ Battle topilmadi yoki tugagan.', mainMenu());

  const p = findParticipant(lb, participantId);
  if (!p) return ctx.reply('❌ Ishtirokchi topilmadi.', mainMenu());

  const uid = ctx.from.id;

  // Kanalga obuna tekshiruvi
  const subscribed = await isMemberOf(bot, uid, lb.channel);
  if (!subscribed) {
    const channelLink = `https://t.me/${lb.channel.replace('@', '')}`;
    return ctx.reply(
      `❌ Comment yozish uchun avval ${lb.channel} kanaliga obuna bo'ling, so'ng qaytadan urinib ko'ring!`,
      Markup.inlineKeyboard([[Markup.button.url(`📢 ${lb.channel} ga obuna bo'lish`, channelLink)]])
    );
  }

  if (!p.commentedUserIds) p.commentedUserIds = [];
  if (p.commentedUserIds.includes(uid)) {
    return ctx.reply('✅ Siz allaqachon comment qoldirgansiz!', mainMenu());
  }

  setState(ctx.from.id, { step: 'lb_write_comment', battleId: lb.battleId, participantId: p.userId });
  await ctx.reply(`💬 <b>${p.name}</b> uchun commentingizni yozing:`, { parse_mode: 'HTML', ...cancelMenu() });
}

// Matnli comment qabul qilish — markaziy text handler chaqiradi
async function handleCommentTextState(bot, ctx, state) {
  const lb = likebatls[state.battleId];
  if (!lb || !lb.active) { clearState(ctx.from.id); await ctx.reply('❌ Battle topilmadi yoki tugagan.', mainMenu()); return true; }
  const p = findParticipant(lb, state.participantId);
  if (!p) { clearState(ctx.from.id); await ctx.reply('❌ Ishtirokchi topilmadi.', mainMenu()); return true; }

  const uid = ctx.from.id;

  // Obuna tekshiruvi (yozayotganda ham)
  const subscribed = await isMemberOf(bot, uid, lb.channel);
  if (!subscribed) {
    clearState(ctx.from.id);
    await ctx.reply(`❌ Comment yozish uchun avval ${lb.channel} kanaliga obuna bo'ling!`, mainMenu());
    return true;
  }

  if (!p.commentedUserIds) p.commentedUserIds = [];
  if (p.commentedUserIds.includes(uid)) {
    clearState(ctx.from.id);
    await ctx.reply('✅ Siz allaqachon comment qoldirgansiz!', mainMenu());
    return true;
  }

  const commentText = ctx.message.text.trim();
  const fromName = ctx.from.username ? `@${ctx.from.username}` : (ctx.from.first_name || `ID:${uid}`);

  p.commentedUserIds.push(uid);
  p.comments += 1;
  recalcScore(p, lb);
  saveLikebatls();
  await updateParticipantPost(bot, lb, p);
  bumpActivity(uid, 2);

  clearState(ctx.from.id);
  await ctx.reply('✅ Commentingiz yuborildi va ball qo\'shildi!', mainMenu());

  // Kanalga post tashlamaymiz: comment faqat bot orqali foydalanuvchiga qaytadi.
  // Zarur bo'lsa, shu yerda keyinroq DM yoki log qo'shish mumkin.

  return true;
}

function registerPaidReactionListeners(bot) {
  const handlePaidReactionUpdate = async (ctx, update) => {
    try {
      const chatId = update?.chat?.id;
      const messageId = update?.message_id;
      if (chatId === undefined || messageId === undefined) return;

      const lb = Object.values(likebatls).find(l => String(l.chatId) === String(chatId) && l.active);
      if (!lb) return;

      const p = findParticipantByMessage(lb, messageId);
      if (!p) return;

      const { delta, currentCount, previousCount } = getPaidReactionDelta(update, p);
      if (!delta) {
        p.paidReactionCount = currentCount;
        saveLikebatls();
        return;
      }

      p.paidReactionCount = currentCount;
      p.stars = Math.max(0, Number(p.stars || 0) + delta);
      recalcScore(p, lb);
      saveLikebatls();
      await updateParticipantPost(bot, lb, p);
    } catch (e) {
      console.log('[PAID-REACTION] xato:', e.message);
    }
  };

  bot.on('message_reaction_count', async (ctx) => {
    await handlePaidReactionUpdate(ctx, ctx.update.message_reaction_count);
  });

  bot.on('message_reaction', async (ctx) => {
    await handlePaidReactionUpdate(ctx, ctx.update.message_reaction);
  });
}

function registerStarsListeners(bot) {
  bot.on('pre_checkout_query', async (ctx) => {
    try { await ctx.answerPreCheckoutQuery(true); } catch (e) {}
  });

  bot.on('successful_payment', async (ctx) => {
    try {
      const payload = ctx.message.successful_payment.invoice_payload || '';
      const m = payload.match(/^lbstars-([^-]+)-(\d+)$/);
      if (!m) return;
      const lb = likebatls[m[1]];
      if (!lb || !lb.active) return;
      const p = findParticipant(lb, m[2]);
      if (!p) return;

      const amount = ctx.message.successful_payment.total_amount || 0;
      p.stars += amount;
      recalcScore(p, lb);
      saveLikebatls();
      await updateParticipantPost(bot, lb, p);
      bumpActivity(ctx.from.id, 3);

      await ctx.reply(`⭐ Rahmat! ${amount} Stars ${p.name} hisobiga qo'shildi.`);
    } catch (e) { console.log('[STARS] xato:', e.message); }
  });
}

// ============================================================
//   BATTLENI YAKUNLASH
// ============================================================
async function finishLikebatl(bot, lb) {
  lb.active = false;
  lb.finishedAt = Date.now();
  saveLikebatls();

  const sorted = [...lb.participants].sort((a, b) => b.score - a.score);
  let text = `⛔ <b>LIKE BATTLE TUGADI!</b>\n\n🏆 <b>Yakuniy natijalar:</b>\n\n`;
  if (sorted.length === 0) text += 'Ishtirokchilar bo\'lmadi.';
  else sorted.forEach((p, i) => {
    const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
    text += `${medal} ${p.name} — ${p.score} ball\n`;
  });

  try { await bot.telegram.sendMessage(lb.chatId, text, { parse_mode: 'HTML' }); } catch (e) {}
}

// ============================================================
//   "MENING LIKE BATTLELARIM" MENYUSI
// ============================================================
async function showMyLikebatlsMenu(bot, ctx) {
  const all = Object.values(likebatls);
  const mine = [];
  for (const lb of all) {
    if (lb.owner === ctx.from.id || await isChannelAdminOf(bot, ctx.from.id, lb.chatId)) mine.push(lb);
  }
  if (mine.length === 0) {
    return ctx.reply(
      '🥊 Siz admin bo\'lgan kanallarda hali like battle yo\'q.\n\n"➕ Like battle yaratish" tugmasi orqali botda yarating, yoki kanalda <code>#batl</code> yozing.',
      { parse_mode: 'HTML', ...mainMenu() }
    );
  }

  const active   = mine.filter(l => l.active);
  const pending  = mine.filter(l => !l.setupDone && !l.active);
  const finished = mine.filter(l => l.setupDone === true && !l.active);
  const buttons  = [];

  active.forEach(l => buttons.push([Markup.button.callback(`🟢 ${l.channel} (${l.participants.length})`, `lbm_${l.battleId}`)]));
  pending.forEach(l => buttons.push([Markup.button.callback(`🔵 ${l.channel} (sozlanmoqda)`, `lbsetupmenu_${l.battleId}`)]));
  finished.slice(0, 8).forEach(l => buttons.push([Markup.button.callback(`🔴 ${l.channel}`, `lbs_${l.battleId}`)]));

  await ctx.reply(`🥊 <b>Mening like battlelarim</b>\n\n🟢 Aktiv: ${active.length}\n🔵 Sozlanmoqda: ${pending.length}\n🔴 Tugagan: ${finished.length}`, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
}

// ============================================================
//   BOTDA LIKE BATTLE YARATISH WIZARD
// ============================================================
function buildCreateBallMenu(state) {
  let text = `⚙️ <b>Ball sozlamalari</b>\n\n`;
  text += `❤️ Reaksiya — <b>${state.pointsPerReaction}</b> ball\n`;
  text += `⭐ Stars — <b>${state.pointsPerStars}</b> ball\n`;
  text += `💬 Comment — <b>${state.pointsPerComment}</b> ball\n\n`;
  text += `Kerak bo'lsa o'zgartiring, tayyor bo'lsa "✅ Davom etish"ni bosing.`;
  return text;
}

function buildCreateBallKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('❤️ Reaksiya ballini o\'zgartirish', 'lbc_edit_reaction')],
    [Markup.button.callback('⭐ Stars ballini o\'zgartirish', 'lbc_edit_stars')],
    [Markup.button.callback('💬 Comment ballini o\'zgartirish', 'lbc_edit_comment')],
    [Markup.button.callback('✅ Davom etish', 'lbc_continue')]
  ]);
}

function registerLikebatlCreationWizard(bot) {
  bot.hears('➕ Like battle yaratish', async (ctx) => {
    const user = getUser(ctx);
    if (user.banned) return ctx.reply('🚫 Siz ban qilingansiz.');
    setState(ctx.from.id, { step: 'lbc_text' });
    await ctx.reply(
      '🥊 <b>Like battle yaratish</b>\n\n📝 Battle matnini kiriting (faqat shu matn postga chiqadi):',
      { parse_mode: 'HTML', ...cancelMenu() }
    );
  });

  bot.action('lbc_edit_reaction', async (ctx) => {
    const state = getState(ctx.from.id);
    if (!state || state.step !== 'lbc_ballmenu') return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    state.step = 'lbc_input_reaction';
    setState(ctx.from.id, state);
    await ctx.reply(`❤️ Reaksiya uchun yangi ball kiriting (hozir: ${state.pointsPerReaction}):`, cancelMenu());
  });

  bot.action('lbc_edit_stars', async (ctx) => {
    const state = getState(ctx.from.id);
    if (!state || state.step !== 'lbc_ballmenu') return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    state.step = 'lbc_input_stars';
    setState(ctx.from.id, state);
    await ctx.reply(`⭐ Stars uchun yangi ball kiriting (hozir: ${state.pointsPerStars}):`, cancelMenu());
  });

  bot.action('lbc_edit_comment', async (ctx) => {
    const state = getState(ctx.from.id);
    if (!state || state.step !== 'lbc_ballmenu') return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    state.step = 'lbc_input_comment';
    setState(ctx.from.id, state);
    await ctx.reply(`💬 Comment uchun yangi ball kiriting (hozir: ${state.pointsPerComment}):`, cancelMenu());
  });

  bot.action('lbc_continue', async (ctx) => {
    const state = getState(ctx.from.id);
    if (!state || state.step !== 'lbc_ballmenu') return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    state.step = 'lbc_stop_choice';
    setState(ctx.from.id, state);
    try { await ctx.editMessageText('✅ Ball sozlamalari saqlandi.'); } catch (e) {}
    await ctx.reply(
      '🏁 Battle qachon to\'xtatilsin?',
      Markup.inlineKeyboard([
        [Markup.button.callback('⏰ Vaqtga qarab', 'lbc_stop_time')],
        [Markup.button.callback('🔴 O\'zim stop qilaman', 'lbc_stop_manual')]
      ])
    );
  });

  bot.action('lbc_stop_time', async (ctx) => {
    const state = getState(ctx.from.id);
    if (!state || state.step !== 'lbc_stop_choice') return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    state.step = 'lbc_stop_time_input';
    setState(ctx.from.id, state);
    try { await ctx.editMessageText('⏰ Vaqtga qarab to\'xtatish tanlandi.'); } catch (e) {}
    await ctx.reply('Tugash vaqtini kiriting (GMT+5):\nFormat: <code>KK.OO.YY SS:DD</code>\nMisol: <code>26.06.28 20:00</code>', { parse_mode: 'HTML', ...cancelMenu() });
  });

  bot.action('lbc_stop_manual', async (ctx) => {
    const state = getState(ctx.from.id);
    if (!state || state.step !== 'lbc_stop_choice') return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    state.endAt = null;
    state.step = 'lbc_channel';
    setState(ctx.from.id, state);
    try { await ctx.editMessageText('🔴 O\'zim stop qilaman tanlandi.'); } catch (e) {}
    await ctx.reply('📢 Endi kanal username kiriting:\nMisol: @mychannel', cancelMenu());
  });
}

async function handleLikebatlCreationTextState(bot, ctx, state) {
  const text = ctx.message.text.trim();

  if (state.step === 'lbc_text') {
    state.battleText = text;
    state.pointsPerReaction = DEFAULT_LIKEBATL_POINTS.reaction;
    state.pointsPerStars = DEFAULT_LIKEBATL_POINTS.stars;
    state.pointsPerComment = DEFAULT_LIKEBATL_POINTS.comment;
    state.step = 'lbc_ballmenu';
    setState(ctx.from.id, state);
    await ctx.reply(buildCreateBallMenu(state), { parse_mode: 'HTML', reply_markup: buildCreateBallKeyboard().reply_markup });
    return true;
  }

  if (state.step === 'lbc_input_reaction' || state.step === 'lbc_input_stars' || state.step === 'lbc_input_comment') {
    const v = parseInt(text, 10);
    if (isNaN(v) || v < 0) { await ctx.reply('❌ To\'g\'ri son kiriting.', cancelMenu()); return true; }
    if (state.step === 'lbc_input_reaction') state.pointsPerReaction = v;
    if (state.step === 'lbc_input_stars') state.pointsPerStars = v;
    if (state.step === 'lbc_input_comment') state.pointsPerComment = v;
    state.step = 'lbc_ballmenu';
    setState(ctx.from.id, state);
    await ctx.reply('✅ Saqlandi.', mainMenu());
    await ctx.reply(buildCreateBallMenu(state), { parse_mode: 'HTML', reply_markup: buildCreateBallKeyboard().reply_markup });
    return true;
  }

  if (state.step === 'lbc_stop_time_input') {
    const ms = parseGmt5DateTime(text);
    if (!ms) { await ctx.reply('❌ Format noto\'g\'ri. Misol: 26.06.28 20:00', cancelMenu()); return true; }
    if (ms <= Date.now()) { await ctx.reply('❌ Bu vaqt allaqachon o\'tib ketgan.', cancelMenu()); return true; }
    state.endAt = ms;
    state.step = 'lbc_channel';
    setState(ctx.from.id, state);
    try { await ctx.editMessageText('⏰ Vaqt saqlandi.'); } catch (e) {}
    await ctx.reply('📢 Endi kanal username kiriting:\nMisol: @mychannel', cancelMenu());
    return true;
  }

  if (state.step === 'lbc_channel') {
    let channel = text;
    if (!channel.startsWith('@')) channel = '@' + channel;

    let chatInfo;
    try { chatInfo = await ctx.telegram.getChat(channel); }
    catch (e) { await ctx.reply('❌ Kanal topilmadi.\n\nBotni kanalga admin qilib qo\'shing.', cancelMenu()); return true; }

    try {
      const me = await ctx.telegram.getChatMember(channel, ctx.botInfo.id);
      if (!['administrator', 'creator'].includes(me.status)) {
        await ctx.reply('❌ Bot kanalda admin emas!', cancelMenu()); return true;
      }
    } catch (e) {
      await ctx.reply('❌ Bot kanalda admin emas.', cancelMenu()); return true;
    }

    try {
      const requester = await ctx.telegram.getChatMember(channel, ctx.from.id);
      if (!['administrator', 'creator'].includes(requester.status)) {
        await ctx.reply('❌ Siz bu kanalda admin emassiz!', cancelMenu()); return true;
      }
    } catch (e) {
      await ctx.reply('❌ Siz bu kanalda admin emassiz!', cancelMenu()); return true;
    }

    const battleId = generateId();
    const lb = {
      battleId, owner: ctx.from.id, channel, chatId: chatInfo.id,
      participants: [],
      pointsPerReaction: state.pointsPerReaction,
      pointsPerStars: state.pointsPerStars,
      pointsPerComment: state.pointsPerComment,
      endAt: state.endAt || null,
      active: true, setupDone: true, createdAt: Date.now(),
      announceMessageId: null, messageId: null
    };
    likebatls[battleId] = lb;
    saveLikebatls();
    clearState(ctx.from.id);

    try {
      const msg = await ctx.telegram.sendMessage(
        chatInfo.id, buildLikebatlIntroPost(lb),
        { parse_mode: 'HTML', reply_markup: buildLikebatlIntroKeyboard(lb).reply_markup }
      );
      lb.messageId = msg.message_id;
      saveLikebatls();
      await ctx.reply(
        `✅ Like battle yaratildi!\n\n🆔 <code>${battleId}</code>\n📢 ${channel}`,
        { parse_mode: 'HTML', ...mainMenu() }
      );
    } catch (e) {
      delete likebatls[battleId];
      saveLikebatls();
      await ctx.reply(`❌ Kanalga post yubora olmadi:\n${e.message}`, mainMenu());
    }
    return true;
  }

  return false;
}

// ============================================================
//   ADMIN — LIKE BATTLE BOSHQARUVI (botda)
// ============================================================
function registerLikebatlAdminHandlers(bot) {
  bot.hears('🥊 Mening like battlelarim', async (ctx) => {
    const user = getUser(ctx);
    if (user.banned) return ctx.reply('🚫 Siz ban qilingansiz.');
    return showMyLikebatlsMenu(bot, ctx);
  });

  // Sozlash menyusi (pending #batl)
  bot.action(/^lbsetupmenu_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery('❌ Topilmadi.', { show_alert: true });
    const ok = await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫 Faqat kanal admini.', { show_alert: true });
    await ctx.answerCbQuery();
    await ctx.reply(buildLikebatlSetupMenu(lb), { parse_mode: 'HTML', reply_markup: buildLikebatlSetupKeyboard(lb).reply_markup });
  });

  // Sozlash: ball o'zgartirish
  bot.action(/^lbset_reaction_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    const ok = await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫', { show_alert: true });
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'lbsetup_reaction', battleId: lb.battleId });
    await ctx.reply(`❤️ Yangi ball kiriting (hozir: ${lb.pointsPerReaction}):`, cancelMenu());
  });

  bot.action(/^lbset_stars_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    const ok = await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫', { show_alert: true });
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'lbsetup_stars', battleId: lb.battleId });
    await ctx.reply(`⭐ Yangi ball kiriting (hozir: ${lb.pointsPerStars}):`, cancelMenu());
  });

  bot.action(/^lbset_comment_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    const ok = await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫', { show_alert: true });
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'lbsetup_comment', battleId: lb.battleId });
    await ctx.reply(`💬 Yangi ball kiriting (hozir: ${lb.pointsPerComment}):`, cancelMenu());
  });

  // Sozlash: Boshlash
  bot.action(/^lbset_start_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery('❌ Topilmadi.', { show_alert: true });
    if (lb.setupDone) return ctx.answerCbQuery('✅ Allaqachon boshlangan.', { show_alert: true });
    const ok = await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫 Faqat kanal admini.', { show_alert: true });
    await ctx.answerCbQuery();

    lb.active = true;
    lb.setupDone = true;
    saveLikebatls();

    try {
      const msg = await bot.telegram.sendMessage(
        lb.chatId, buildLikebatlIntroPost(lb),
        { parse_mode: 'HTML', reply_markup: buildLikebatlIntroKeyboard(lb).reply_markup }
      );
      lb.messageId = msg.message_id;
      saveLikebatls();
    } catch (e) { console.log('[LIKEBATL] intro post xato:', e.message); }

    try { await ctx.editMessageText('✅ Like Battle boshlandi! Ishtirokchilar qo\'shila boshlaydi.'); } catch (e) {}
  });

  // Jonli battle boshqaruvi
  bot.action(/^lbm_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery('❌ Topilmadi.', { show_alert: true });
    const ok = lb.owner === ctx.from.id || await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery();

    const sorted = [...lb.participants].sort((a, b) => b.score - a.score);
    let text = `🥊 <b>Like Battle Boshqaruvi</b>\n\n📢 ${lb.channel}\n`;
    text += `👥 Ishtirokchilar: ${lb.participants.length}\n`;
    text += `📌 ${lb.active ? '🟢 Aktiv' : '🔴 Tugagan'}\n\n`;
    text += `🏆 <b>Reyting:</b>\n`;
    if (sorted.length === 0) text += 'Hali ishtirokchilar yo\'q.';
    else sorted.slice(0, 10).forEach((p, i) => {
      const m = i===0?'🥇':i===1?'🥈':i===2?'🥉':`${i+1}.`;
      text += `${m} ${p.name} — ${p.score} ball\n`;
    });

    const rows = [];
    if (lb.active) {
      rows.push([Markup.button.callback('🔧 Ball sozlamalari', `lbadminsettings_${lb.battleId}`)]);
      rows.push([Markup.button.callback('⛔ Battleni to\'xtatish', `lbstop_${lb.battleId}`)]);
    }
    rows.push([Markup.button.callback('🔄 Yangilash', `lbm_${lb.battleId}`)]);
    rows.push([Markup.button.callback('◀️ Orqaga', 'back_likebatls')]);

    try { await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard(rows).reply_markup }); }
    catch (e) { await ctx.reply(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard(rows).reply_markup }); }
  });

  bot.action(/^lbadminsettings_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    const ok = lb.owner === ctx.from.id || await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫', { show_alert: true });
    await ctx.answerCbQuery();
    await ctx.reply(
      `🔧 <b>Ball sozlamalari</b>\n\n❤️ Reaksiya: ${lb.pointsPerReaction}\n⭐ Stars: ${lb.pointsPerStars}\n💬 Comment: ${lb.pointsPerComment}`,
      { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback(`❤️ Reaksiya: ${lb.pointsPerReaction}`, `lblive_reaction_${lb.battleId}`)],
        [Markup.button.callback(`⭐ Stars: ${lb.pointsPerStars}`, `lblive_stars_${lb.battleId}`)],
        [Markup.button.callback(`💬 Comment: ${lb.pointsPerComment}`, `lblive_comment_${lb.battleId}`)],
        [Markup.button.callback('◀️ Orqaga', `lbm_${lb.battleId}`)]
      ]).reply_markup }
    );
  });

  bot.action(/^lblive_reaction_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'lb_set_reaction', battleId: lb.battleId });
    await ctx.reply(`❤️ Yangi ball kiriting (hozir: ${lb.pointsPerReaction}):`, cancelMenu());
  });

  bot.action(/^lblive_stars_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'lb_set_stars', battleId: lb.battleId });
    await ctx.reply(`⭐ Yangi ball kiriting (hozir: ${lb.pointsPerStars}):`, cancelMenu());
  });

  bot.action(/^lblive_comment_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'lb_set_comment', battleId: lb.battleId });
    await ctx.reply(`💬 Yangi ball kiriting (hozir: ${lb.pointsPerComment}):`, cancelMenu());
  });

  bot.action(/^lbstop_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery('❌ Topilmadi.', { show_alert: true });
    const ok = lb.owner === ctx.from.id || await isChannelAdminOf(bot, ctx.from.id, lb.chatId);
    if (!ok) return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery('⛔ To\'xtatildi.');
    await finishLikebatl(bot, lb);
    try { await ctx.editMessageText('⛔ Like battle to\'xtatildi.'); } catch (e) {}
  });

  bot.action(/^lbs_(.+)$/, async (ctx) => {
    const lb = likebatls[ctx.match[1]];
    if (!lb) return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    const sorted = [...lb.participants].sort((a, b) => b.score - a.score);
    let text = `📊 <b>Like Battle Natijalari</b>\n\n📢 ${lb.channel}\n\n`;
    if (sorted.length === 0) text += 'Ishtirokchilar bo\'lmadi.';
    else sorted.forEach((p, i) => {
      const m = i===0?'🥇':i===1?'🥈':i===2?'🥉':`${i+1}.`;
      text += `${m} ${p.name} — ${p.score} ball\n`;
    });
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', 'back_likebatls')]]).reply_markup });
  });

  bot.action('back_likebatls', async (ctx) => {
    await ctx.answerCbQuery();
    return showMyLikebatlsMenu(bot, ctx);
  });
}

function registerLikeBattleHandlers(bot) {
  registerReactionButtonHandler(bot);
  registerLikebatlCreationWizard(bot);
  registerLikebatlAdminHandlers(bot);
  registerStarsListeners(bot);
}

module.exports = {
  buildLikebatlSetupMenu, buildLikebatlSetupKeyboard,
  recalcScore, finishLikebatl,
  handleLikebatlSetupEntry, handleLikebatlJoin,
  handleCommentDeepLink, handleCommentTextState,
  handleLikebatlCreationTextState,
  autoCreateLikebatl,
  registerLikeBattleHandlers
};
