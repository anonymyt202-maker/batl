const { Markup } = require('telegraf');
const { settings } = require('./db');

const mainMenu = () => Markup.keyboard([
  ['🏆 Battle yaratish', '📋 Mening ovoz battlelarim'],
  ['➕ Konkurs yaratish', '🎲 Mening konkurslarim'],
  ['➕ Like battle yaratish', '🥊 Mening like battlelarim'],
  ['📊 Statistika', 'ℹ️ Yordam']
]).resize();

const cancelMenu = () => Markup.keyboard([['❌ Bekor qilish']]).resize();

const adminPanel = () => Markup.inlineKeyboard([
  [Markup.button.callback('📢 Broadcast', 'admin_broadcast')],
  [Markup.button.callback('🚫 Ban', 'admin_ban'), Markup.button.callback('✅ Unban', 'admin_unban')],
  [Markup.button.callback('📊 Statistika', 'admin_stats')],
  [Markup.button.callback('📋 Battlelar', 'admin_battles')],
  [Markup.button.callback('🏅 Top 10 faol user', 'admin_top10')],
  [Markup.button.callback('➕ Kanal qo\'shish', 'admin_add_channel'),
   Markup.button.callback('➖ Kanal o\'chirish', 'admin_remove_channel')],
  [Markup.button.callback('📝 #boshla post dizayni', 'admin_edit_template')],
  [Markup.button.callback(
    `🤖 Captcha (qatnashish): ${settings.captchaOnJoin ? 'ON ✅' : 'OFF ⛔'}`,
    'admin_toggle_captcha_join'
  )],
  [Markup.button.callback(
    `🤖 Captcha (ovoz berish): ${settings.captchaOnVote ? 'ON ✅' : 'OFF ⛔'}`,
    'admin_toggle_captcha_vote'
  )],
  [
    Markup.button.callback('📤 Users export', 'admin_users_export'),
    Markup.button.callback('📥 Users import', 'admin_users_import')
  ]
]);

module.exports = { mainMenu, cancelMenu, adminPanel };
