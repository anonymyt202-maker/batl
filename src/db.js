const fs = require('fs-extra');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.ensureDirSync(DATA_DIR);

const FILES = {
  users:     path.join(DATA_DIR, 'users.json'),
  battles:   path.join(DATA_DIR, 'battles.json'),
  contests:  path.join(DATA_DIR, 'contests.json'),
  likebatls: path.join(DATA_DIR, 'likebatls.json'),
  settings:  path.join(DATA_DIR, 'settings.json')
};

const DEFAULTS = {
  users: {},
  battles: {},
  contests: {},
  likebatls: {},
  settings: {
    requiredChannels: [],
    captchaOnJoin: false,
    captchaOnVote: false,
    boshlaTemplate: {
      header: '🏆 BATL Boshlandi🥳',
      footer: ''
    }
  }
};

function loadSync(key) {
  const file = FILES[key];
  try {
    if (!fs.existsSync(file)) {
      fs.writeJsonSync(file, DEFAULTS[key], { spaces: 2 });
      return JSON.parse(JSON.stringify(DEFAULTS[key]));
    }
    return fs.readJsonSync(file);
  } catch (e) {
    console.error(`[DB] ${key} o'qishda xato:`, e.message);
    return JSON.parse(JSON.stringify(DEFAULTS[key]));
  }
}

function saveSync(key, data) {
  try {
    fs.writeJsonSync(FILES[key], data, { spaces: 2 });
  } catch (e) {
    console.error(`[DB] ${key} saqlashda xato:`, e.message);
  }
}

const users     = loadSync('users');
const battles   = loadSync('battles');
const contests  = loadSync('contests');
const likebatls = loadSync('likebatls');
const settings  = loadSync('settings');

// Eski versiyalardan migratsiya
if (!settings.boshlaTemplate) {
  settings.boshlaTemplate = { header: '🏆 BATL Boshlandi🥳', footer: '' };
}
// Eski standart headerdan yangi headerga o'tkazish
if (settings.boshlaTemplate.header === '🏆 <b>BATTLE BOSHLANDI</b>') {
  settings.boshlaTemplate.header = '🏆 BATL Boshlandi🥳';
}
if (settings.captchaOnJoin === undefined) settings.captchaOnJoin = false;
if (settings.captchaOnVote === undefined) settings.captchaOnVote = false;
if (!Array.isArray(settings.requiredChannels)) settings.requiredChannels = [];

const saveUsers     = () => saveSync('users', users);
const saveBattles   = () => saveSync('battles', battles);
const saveContests  = () => saveSync('contests', contests);
const saveLikebatls = () => saveSync('likebatls', likebatls);
const saveSettings  = () => saveSync('settings', settings);

module.exports = {
  users, battles, contests, likebatls, settings,
  saveUsers, saveBattles, saveContests, saveLikebatls, saveSettings
};
