import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCompletionProgress,
  formatTelegramCutoffNudgeMessage,
  formatTelegramDailySummaryMessage,
  formatTelegramMemberTag,
  normalizeTelegramUsername,
} from './telegramCommands.js';
import { DEFAULT_MEMBERS, DEFAULT_OFFERS } from '../data/defaultData.js';

describe('telegramCommands', () => {
  it('normalizes Telegram handles and builds clean member tags', () => {
    assert.equal(normalizeTelegramUsername('@TrungBao_Cap '), 'trungbao_cap');
    assert.equal(normalizeTelegramUsername('bad handle!@#'), 'badhandle');

    assert.equal(
      formatTelegramMemberTag({ name: 'Trung Bảo', telegramUsername: '@BaoCap' }),
      '<b>Trung Bảo</b> (@baocap)'
    );
    assert.equal(
      formatTelegramMemberTag({ name: 'Hiếu' }),
      '<b>Hiếu</b>'
    );
  });

  it('computes real-time completion progress and formats unfinished nudge', () => {
    const members = DEFAULT_MEMBERS.slice(0, 2);
    const campaigns = DEFAULT_OFFERS.slice(0, 2);
    const matrix = {
      [campaigns[0].id]: { [members[0].id]: 2, [members[1].id]: 1 },
      [campaigns[1].id]: { [members[0].id]: 0, [members[1].id]: 3 },
    };
    const completionsForDate = {
      [campaigns[0].id]: { [members[0].id]: true },
    };

    const progress = computeCompletionProgress({
      members,
      campaigns,
      matrix,
      completionsForDate,
      dateStr: '2026-11-23',
    });
    assert.equal(progress.totalCap, 6);
    assert.equal(progress.completedCap, 2);
    assert.equal(progress.percent, 33);
    assert.equal(progress.completedMembers.length, 1);
    assert.equal(progress.unfinishedByMember.length, 1);

    const nudgeMsg = formatTelegramCutoffNudgeMessage({
      groupId: 'group-1',
      groupName: 'Nhóm 1',
      dateStr: '2026-11-23',
      members,
      campaigns,
      matrix,
      completionsForDate,
    });
    assert.match(nudgeMsg, /🎩 <b>Quản gia nhắc nhẹ/);
    assert.match(nudgeMsg, /Hiếu/);
    assert.match(nudgeMsg, /2\/6 CAP/);
  });

  it('uses Bot label for secondary groups and formats daily summary with tomorrow shifts', () => {
    const members = DEFAULT_MEMBERS.slice(0, 1);
    const campaigns = DEFAULT_OFFERS.slice(0, 1);
    const matrix = { [campaigns[0].id]: { [members[0].id]: 2 } };

    const nudgeG2 = formatTelegramCutoffNudgeMessage({
      groupId: 'group-2',
      groupName: 'Nhóm 2',
      dateStr: '2026-11-24',
      members,
      campaigns,
      matrix,
      completionsForDate: {},
    });
    assert.match(nudgeG2, /🤖 <b>Bot nhắc nhẹ/);
    assert.doesNotMatch(nudgeG2, /Quản gia/);

    const summary = formatTelegramDailySummaryMessage({
      groupName: 'Nhóm 2',
      dateStr: '2026-11-24',
      members,
      campaigns,
      matrix,
      completionsForDate: { [campaigns[0].id]: { [members[0].id]: true } },
    });
    assert.match(summary, /Tổng kết cuối ngày 24\/11/);
    assert.match(summary, /2\/2 CAP \(100%\)/);
    assert.match(summary, /25\/11/);
  });
});
