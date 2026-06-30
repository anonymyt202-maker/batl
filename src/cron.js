const cron = require('node-cron');
const { battles, contests, likebatls, saveBattles, saveContests, saveLikebatls, users, saveUsers } = require('./db');
const { isMemberOf } = require('./helpers');
const { declareWinner, stopBattleNoWinner, getVotesForParticipant, updateBattlePost } = require('./modules/voteBattle');
const { finishRandomContest, publishContestNow } = require('./modules/randomContest');

// ============================================================
//   HAR 5 DAQIQADA: ovoz berganlarning kanal a'zoligini tekshirish.
//   Kanaldan chiqib ketgan bo'lsa — ovozi bekor qilinadi (-1).
// ============================================================
async function recheckVoterSubscriptions(bot) {
  for (const battle of Object.values(battles)) {
    if (!battle.active) continue;
    const voterIds = Object.keys(battle.votes || {});
    if (voterIds.length === 0) continue;

    let changed = false;
    for (const voterId of voterIds) {
      const stillMember = await isMemberOf(bot, Number(voterId), battle.channel);
      if (!stillMember) {
        const targetUsername = battle.votes[voterId].username;
        delete battle.votes[voterId];
        changed = true;

        if (users[voterId]) {
          users[voterId].votes = Math.max(0, (users[voterId].votes || 0) - 1);
          saveUsers();
        }

        console.log(`[CRON] Ovoz bekor qilindi: voter=${voterId} target=@${targetUsername} battle=${battle.battleId} (kanaldan chiqib ketgan)`);
      }
    }

    if (changed) {
      saveBattles();
      await updateBattlePost(bot, battle);
    }
  }
}

// ============================================================
//   AVTO-STOP TEKSHIRUVI: vaqt asosida tugashi kerak bo'lgan
//   #boshla battlelar, #random konkurslar va #batl like battlelar.
// ============================================================
async function checkAutoStops(bot) {
  const now = Date.now();

  // ── #boshla: vaqt tugagan bo'lsa to'xtatamiz ──
  for (const battle of Object.values(battles)) {
    if (!battle.active) continue;
    if (battle.endAt && now >= battle.endAt) {
      const sorted = battle.participants
        .map(u => ({ username: u, count: getVotesForParticipant(battle, u) }))
        .sort((a, b) => b.count - a.count);

      if (sorted.length > 0 && sorted[0].count > 0) {
        await declareWinner(bot, battle, sorted[0].username);
      } else {
        await stopBattleNoWinner(bot, battle, `⛔ <b>Battle vaqt tugaganligi sababli yakunlandi.</b>\n\n🎁 Sovrin: ${battle.text}\n\nG'olib aniqlanmadi (ovoz yo'q edi).`);
      }
    }
  }

  // ── #random: vaqt tugagan bo'lsa avto-yakunlaymiz ──
  for (const contest of Object.values(contests)) {
    if (contest.type !== 'random' || !contest.active) continue;
    if (contest.endAt && now >= contest.endAt) {
      await finishRandomContest(bot, contest);
    }
  }

  // ── #random: rejalashtirilgan e'lon vaqti yetganlarni publish qilamiz ──
  for (const contest of Object.values(contests)) {
    if (contest.type !== 'random' || !contest.pendingPublish) continue;
    if (contest.publishAt && now >= contest.publishAt) {
      await publishContestNow(bot.telegram, contest);
    }
  }

  // ── #batl: vaqt asosida to'xtatish belgilangan bo'lsa yakunlaymiz ──
  for (const lb of Object.values(likebatls)) {
    if (!lb.active || !lb.setupDone) continue;
    if (lb.endAt && now >= lb.endAt) {
      const { finishLikebatl } = require('./modules/likeBattle');
      await finishLikebatl(bot, lb);
    }
  }
}

function startCronJobs(bot) {
  // Har 5 daqiqada obunani tekshirish
  cron.schedule('*/5 * * * *', () => {
    recheckVoterSubscriptions(bot).catch(e => console.log('[CRON] recheckVoterSubscriptions xato:', e.message));
  });

  // Har 1 daqiqada vaqt asosidagi auto-stoplar va rejalashtirilgan e'lonlarni tekshirish
  cron.schedule('* * * * *', () => {
    checkAutoStops(bot).catch(e => console.log('[CRON] checkAutoStops xato:', e.message));
  });

  console.log('⏰ Cron vazifalar ishga tushdi: har 5 daqiqada obuna tekshiruvi, har 1 daqiqada auto-stop/publish tekshiruvi.');
}

module.exports = { startCronJobs, recheckVoterSubscriptions, checkAutoStops };
