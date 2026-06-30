const { Markup } = require('telegraf');
const path = require('path');
const fs = require('fs-extra');
const { isAdmin } = require('../config');
const { users, battles, contests, likebatls, settings, saveUsers, saveSettings } = require('../db');
const { findUserByQuery, topActiveUsers } = require('../helpers');
const { setState, getState, clearState } = require('../state');
const { mainMenu, cancelMenu, adminPanel } = require('../keyboards');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');

function refreshAdminPanelMarkup() { return adminPanel(); }

function adminOverviewText() {
  const totalUsers    = Object.keys(users).length;
  const bannedUsers   = Object.values(users).filter(u => u.banned).length;
  const totalBattles  = Object.keys(battles).length;
  const activeBattles = Object.values(battles).filter(b => b.active).length;
  const totalContests = Object.keys(contests).length;
  const totalLikebatl = Object.keys(likebatls).length;

  return `⚙️ <b>Admin Panel</b>\n\n` +
    `👥 Foydalanuvchilar: ${totalUsers}\n` +
    `🚫 Banlangan: ${bannedUsers}\n` +
    `🏆 Jami #boshla battlelar: ${totalBattles}\n` +
    `🟢 Aktiv: ${activeBattles}\n` +
    `🎲 #random soni: ${totalContests}\n` +
    `🥊 #batl (like battle) soni: ${totalLikebatl}\n\n` +
    `📢 Majburiy kanallar:\n${settings.requiredChannels.map(c => `• ${c}`).join('\n') || 'Yo\'q'}`;
}

async function sendBroadcast(bot, ctx, messageId) {
  const uids = Object.keys(users);
  let sent = 0, failed = 0;
  await ctx.reply(`📢 Broadcast boshlandi... ${uids.length} ta foydalanuvchi`);
  for (const uid of uids) {
    try { await bot.telegram.copyMessage(uid, ctx.from.id, messageId); sent++; }
    catch (e) { failed++; }
    await new Promise(r => setTimeout(r, 55));
  }
  clearState(ctx.from.id);
  await ctx.reply(`✅ Broadcast tugadi!\n✅ Yuborildi: ${sent}\n❌ Xato: ${failed}`, mainMenu());
}

function registerAdminHandlers(bot) {
  bot.use(async (ctx, next) => {
    const data = ctx.callbackQuery && ctx.callbackQuery.data;
    if (data && (data.startsWith('admin_') || data.startsWith('rch_'))) {
      if (!isAdmin(ctx.from.id)) {
        return ctx.answerCbQuery('🚫 Sizda ruxsat yo\'q.', { show_alert: true });
      }
    }
    return next();
  });

  bot.command('admin', async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    return ctx.reply(adminOverviewText(), { parse_mode: 'HTML', ...refreshAdminPanelMarkup() });
  });

  bot.action('admin_broadcast', async (ctx) => {
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'admin_broadcast' });
    await ctx.reply('📢 Broadcast xabarini yuboring (matn, rasm, video, gif, stiker...):', cancelMenu());
  });

  bot.action('admin_ban', async (ctx) => {
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'admin_ban_user' });
    await ctx.reply('🚫 Ban qilish uchun user ID yoki @username:', cancelMenu());
  });

  bot.action('admin_unban', async (ctx) => {
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'admin_unban_user' });
    await ctx.reply('✅ Unban qilish uchun user ID yoki @username:', cancelMenu());
  });

  bot.action('admin_stats', async (ctx) => {
    await ctx.answerCbQuery();
    const totalVotes = Object.values(battles).reduce((a, b) => a + Object.keys(b.votes).length, 0);
    const text = `📊 <b>Bot Statistikasi</b>\n\n` +
      `👥 Foydalanuvchilar: ${Object.keys(users).length}\n` +
      `🚫 Banlangan: ${Object.values(users).filter(u=>u.banned).length}\n` +
      `🏆 Jami battlelar: ${Object.keys(battles).length}\n` +
      `🟢 Aktiv: ${Object.values(battles).filter(b=>b.active).length}\n` +
      `📦 Jami ovozlar: ${totalVotes}\n` +
      `🎲 #random: ${Object.keys(contests).length}\n` +
      `🥊 #batl (like): ${Object.keys(likebatls).length}\n\n` +
      `📢 Majburiy kanallar:\n${settings.requiredChannels.map(c=>`• ${c}`).join('\n')||'Yo\'q'}`;
    await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', 'admin_back')]]).reply_markup });
  });

  bot.action('admin_battles', async (ctx) => {
    await ctx.answerCbQuery();
    const all = Object.values(battles);
    let text = `📋 <b>Barcha Battlelar</b> (${all.length})\n\n`;
    if (all.length === 0) { text += 'Hali battle yo\'q.'; }
    else { all.slice(0,20).forEach(b => { const v=Object.keys(b.votes).length; text += `${b.active?'🟢':'🔴'} ${b.text.substring(0,20)} | ${b.channel} | ${v}${b.target ? '/'+b.target : ''}\n`; }); }
    await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', 'admin_back')]]).reply_markup });
  });

  bot.action('admin_top10', async (ctx) => {
    await ctx.answerCbQuery();
    const top = topActiveUsers(10);
    let text = `🏅 <b>Top 10 faol foydalanuvchilar</b>\n\n`;
    if (top.length === 0) { text += 'Hali ma\'lumot yo\'q.'; }
    else {
      top.forEach((u, i) => {
        const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
        text += `${medal} ${u.username ? '@' + u.username : 'ID:' + u.id} — ${u.activityScore || 0} ball\n`;
      });
    }
    await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('◀️ Orqaga', 'admin_back')]]).reply_markup });
  });

  bot.action('admin_back', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.editMessageText(adminOverviewText(), { parse_mode: 'HTML', reply_markup: refreshAdminPanelMarkup().reply_markup });
  });

  bot.action('admin_add_channel', async (ctx) => {
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'admin_add_channel' });
    await ctx.reply('➕ Majburiy kanal username kiriting (@kanal):', cancelMenu());
  });

  bot.action('admin_remove_channel', async (ctx) => {
    await ctx.answerCbQuery();
    if (settings.requiredChannels.length === 0) return ctx.reply('Majburiy kanallar yo\'q.');
    const buttons = settings.requiredChannels.map(ch => [Markup.button.callback(`❌ ${ch}`, `rch_${ch}`)]);
    await ctx.editMessageText('➖ O\'chirish uchun kanalni tanlang:', { reply_markup: Markup.inlineKeyboard(buttons).reply_markup });
  });

  bot.action(/^rch_(.+)$/, async (ctx) => {
    const ch = ctx.match[1];
    settings.requiredChannels = settings.requiredChannels.filter(c => c !== ch);
    saveSettings();
    await ctx.answerCbQuery(`✅ ${ch} o'chirildi.`);
    await ctx.editMessageText(`✅ ${ch} majburiy kanallardan o'chirildi.`);
  });

  bot.action('admin_toggle_captcha_join', async (ctx) => {
    settings.captchaOnJoin = !settings.captchaOnJoin;
    saveSettings();
    await ctx.answerCbQuery(`Captcha (qatnashish): ${settings.captchaOnJoin ? 'yoqildi ✅' : 'o\'chirildi ⛔'}`);
    try { await ctx.editMessageReplyMarkup(refreshAdminPanelMarkup().reply_markup); } catch (e) {}
  });

  bot.action('admin_toggle_captcha_vote', async (ctx) => {
    settings.captchaOnVote = !settings.captchaOnVote;
    saveSettings();
    await ctx.answerCbQuery(`Captcha (ovoz berish): ${settings.captchaOnVote ? 'yoqildi ✅' : 'o\'chirildi ⛔'}`);
    try { await ctx.editMessageReplyMarkup(refreshAdminPanelMarkup().reply_markup); } catch (e) {}
  });

  bot.action('admin_edit_template', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(
      `📝 <b>#boshla post dizayni</b>\n\nHozirgi sarlavha:\n${settings.boshlaTemplate.header}\n\nHozirgi pastki matn:\n${settings.boshlaTemplate.footer || '(yo\'q)'}`,
      { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback('✏️ Sarlavhani o\'zgartirish', 'admin_template_header')],
        [Markup.button.callback('✏️ Pastki matnni o\'zgartirish', 'admin_template_footer')]
      ]).reply_markup }
    );
  });

  bot.action('admin_template_header', async (ctx) => {
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'admin_edit_template_header' });
    await ctx.reply('✏️ Yangi sarlavha matnini kiriting (HTML teglarga ruxsat: <b>, <i> va h.k.):', cancelMenu());
  });

  bot.action('admin_template_footer', async (ctx) => {
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'admin_edit_template_footer' });
    await ctx.reply('✏️ Yangi pastki matnni kiriting:', cancelMenu());
  });

  // ============================================================
  //   USERS.JSON EXPORT / IMPORT
  // ============================================================
  bot.action('admin_users_export', async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery('🚫 Ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery();
    const usersFile = path.join(DATA_DIR, 'users.json');
    try {
      if (!fs.existsSync(usersFile)) {
        return ctx.reply('❌ users.json fayli topilmadi.');
      }
      await ctx.replyWithDocument(
        { source: usersFile, filename: 'users.json' },
        { caption: `👥 <b>users.json</b>\n\nJami: ${Object.keys(users).length} ta foydalanuvchi`, parse_mode: 'HTML' }
      );
    } catch (e) {
      await ctx.reply(`❌ Export xato: ${e.message}`);
    }
  });

  bot.action('admin_users_import', async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery('🚫 Ruxsat yo\'q.', { show_alert: true });
    await ctx.answerCbQuery();
    setState(ctx.from.id, { step: 'admin_import_users' });
    await ctx.reply(
      '📥 <b>users.json import</b>\n\n' +
      'Endi users.json faylini yuboring.\n\n' +
      '⚠️ <b>Diqqat:</b> Bu amaldagi users.json ustiga yozadi!\n\n' +
      'Bekor qilish uchun "❌ Bekor qilish" ni bosing.',
      { parse_mode: 'HTML', ...cancelMenu() }
    );
  });

  // Faylni qabul qilish (document)
  bot.on(['document'], async (ctx, next) => {
    const state = getState(ctx.from.id);

    // Broadcast uchun
    if (state && state.step === 'admin_broadcast') {
      return sendBroadcast(bot, ctx, ctx.message.message_id);
    }

    // Users import uchun
    if (state && state.step === 'admin_import_users') {
      if (!isAdmin(ctx.from.id)) return;
      const doc = ctx.message.document;
      if (!doc.file_name || !doc.file_name.endsWith('.json')) {
        return ctx.reply('❌ Faqat .json fayl qabul qilinadi.');
      }
      if (doc.file_size > 10 * 1024 * 1024) {
        return ctx.reply('❌ Fayl hajmi 10MB dan katta bo\'lmasin.');
      }

      try {
        const fileLink = await ctx.telegram.getFileLink(doc.file_id);
        const https = require('https');
        const http = require('http');
        const url = fileLink.toString();

        const rawData = await new Promise((resolve, reject) => {
          const client = url.startsWith('https') ? https : http;
          let data = '';
          client.get(url, (res) => {
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data));
            res.on('error', reject);
          }).on('error', reject);
        });

        let parsed;
        try {
          parsed = JSON.parse(rawData);
        } catch (e) {
          clearState(ctx.from.id);
          return ctx.reply('❌ JSON format noto\'g\'ri.', mainMenu());
        }

        if (typeof parsed !== 'object' || Array.isArray(parsed)) {
          clearState(ctx.from.id);
          return ctx.reply('❌ users.json noto\'g\'ri format (object bo\'lishi kerak).', mainMenu());
        }

        // users ob'ektiga yangi ma'lumotlarni ko'chiramiz
        Object.keys(users).forEach(k => delete users[k]);
        Object.assign(users, parsed);
        saveUsers();

        clearState(ctx.from.id);
        await ctx.reply(
          `✅ <b>Import muvaffaqiyatli!</b>\n\n👥 Jami: ${Object.keys(users).length} ta foydalanuvchi yuklandi.`,
          { parse_mode: 'HTML', ...mainMenu() }
        );
      } catch (e) {
        clearState(ctx.from.id);
        await ctx.reply(`❌ Import xato: ${e.message}`, mainMenu());
      }
      return;
    }

    return next();
  });

  bot.on(['photo', 'video', 'animation', 'sticker', 'voice', 'audio'], async (ctx, next) => {
    const state = getState(ctx.from.id);
    if (!state || state.step !== 'admin_broadcast') return next();
    await sendBroadcast(bot, ctx, ctx.message.message_id);
  });
}

// Admin bilan bog'liq matnli holatlar — markaziy text handlerdan chaqiriladi
async function handleAdminTextState(ctx, state) {
  const text = ctx.message.text.trim();

  if (state.step === 'admin_edit_template_header') {
    settings.boshlaTemplate.header = text;
    saveSettings();
    clearState(ctx.from.id);
    await ctx.reply('✅ Battle post sarlavhasi yangilandi.', mainMenu());
    return true;
  }

  if (state.step === 'admin_edit_template_footer') {
    settings.boshlaTemplate.footer = text;
    saveSettings();
    clearState(ctx.from.id);
    await ctx.reply('✅ Battle post pastki matni yangilandi.', mainMenu());
    return true;
  }

  if (state.step === 'admin_ban_user') {
    const target = findUserByQuery(text);
    if (!target) { clearState(ctx.from.id); await ctx.reply('❌ Topilmadi.', mainMenu()); return true; }
    users[String(target.id)].banned = true;
    saveUsers();
    clearState(ctx.from.id);
    await ctx.reply(`🚫 @${target.username || target.id} ban qilindi.`, mainMenu());
    return true;
  }

  if (state.step === 'admin_unban_user') {
    const target = findUserByQuery(text);
    if (!target) { clearState(ctx.from.id); await ctx.reply('❌ Topilmadi.', mainMenu()); return true; }
    users[String(target.id)].banned = false;
    saveUsers();
    clearState(ctx.from.id);
    await ctx.reply(`✅ @${target.username || target.id} unban qilindi.`, mainMenu());
    return true;
  }

  if (state.step === 'admin_add_channel') {
    let ch = text;
    if (!ch.startsWith('@')) ch = '@' + ch;
    if (!settings.requiredChannels.includes(ch)) { settings.requiredChannels.push(ch); saveSettings(); }
    clearState(ctx.from.id);
    await ctx.reply(`✅ ${ch} majburiy kanallarga qo'shildi.`, mainMenu());
    return true;
  }

  if (state.step === 'admin_remove_channel') {
    let ch = text;
    if (!ch.startsWith('@')) ch = '@' + ch;
    settings.requiredChannels = settings.requiredChannels.filter(c => c !== ch);
    saveSettings();
    clearState(ctx.from.id);
    await ctx.reply(`✅ ${ch} o'chirildi.`, mainMenu());
    return true;
  }

  if (state.step === 'admin_import_users') {
    // Matn kelsa — faqat faylni kutayotganimizni eslatamiz
    await ctx.reply('📥 Iltimos, users.json faylini yuboring (hujjat sifatida).', cancelMenu());
    return true;
  }

  return false;
}

module.exports = { registerAdminHandlers, handleAdminTextState, sendBroadcast, adminOverviewText };
