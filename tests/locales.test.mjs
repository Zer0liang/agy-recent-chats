import test from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGE_LABELS, MESSAGES, SUPPORTED_LANGUAGES, matchLocale } from '../sidecars/recent_chats/lib/locales.mjs';

test('all 13 locales are complete, include position labels, and contain no powertools copy', () => {
  assert.equal(SUPPORTED_LANGUAGES.length, 13);
  const expectedKeys = Object.keys(MESSAGES.en).sort();
  assert.ok(expectedKeys.includes('settingPosition'));
  assert.ok(expectedKeys.includes('positionTop'));
  assert.ok(expectedKeys.includes('positionBottom'));
  for (const deadKey of ['updatedAt', 'previewLoading', 'previewEmpty']) {
    assert.equal(expectedKeys.includes(deadKey), false, `Dead locale key should be removed: ${deadKey}`);
  }

  for (const lang of SUPPORTED_LANGUAGES) {
    assert.ok(LANGUAGE_LABELS[lang], `Missing language label for ${lang}`);
    const pack = MESSAGES[lang];
    assert.ok(pack, `Missing locale dictionary for ${lang}`);
    assert.deepEqual(Object.keys(pack).sort(), expectedKeys, `Key mismatch in locale ${lang}`);
    for (const key of expectedKeys) {
      assert.equal(typeof pack[key], 'string', `Non-string value ${lang}.${key}`);
      assert.ok(pack[key].trim().length > 0, `Empty value ${lang}.${key}`);
      assert.equal(/power\s*tools|ptmod/i.test(pack[key]), false, `Unexpected coupling term in ${lang}.${key}`);
    }
    assert.ok(pack.showMoreCount.includes('{total}'), `Missing {total} placeholder in ${lang}.showMoreCount`);
    assert.ok(pack.itemsCount.includes('{n}'), `Missing {n} placeholder in ${lang}.itemsCount`);
  }
});

test('matchLocale resolves language codes and variants accurately', () => {
  assert.equal(matchLocale('zh-CN'), 'zh-CN');
  assert.equal(matchLocale('zh_TW'), 'zh-TW');
  assert.equal(matchLocale('zh-Hant-HK'), 'zh-TW');
  assert.equal(matchLocale('pt-PT'), 'pt-BR');
  assert.equal(matchLocale('ja-JP'), 'ja');
  assert.equal(matchLocale('en-US'), 'en');
  assert.equal(matchLocale('unknown-XX'), 'en');
});
