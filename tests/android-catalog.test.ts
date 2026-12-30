import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { verify } = require('../scripts/check-play-catalog.cjs');

function synthetic() {
  const slots = ['family-monthly', 'family-annual', 'sos', 'solo-monthly', 'solo-quarterly', 'practice-monthly'];
  const play = slots.map((slot, i) => ({
    product: 'fixture' + (i < 2 ? 0 : i), basePlan: i === 2 ? null : 'base' + i,
    period: ['P1M', 'P1Y', null, 'P1M', 'P3M', 'P1M'][i],
    type: slot === 'sos' ? 'consumable' : 'subscription', active: true,
  }));
  return {
    package: 'com.familybridgeapp.app', play,
    offerings: slots.map((slot, i) => ({
      slot, product: play[i].product, basePlan: play[i].basePlan, familyPlus: i < 2,
      offering: i < 2 ? 'group1' : i === 2 ? 'group2' : 'group3', packageId: 'item' + i,
    })),
  };
}

test('Android catalog compares a synthetic six-slot inventory with shared subscription base plans', () => {
  assert.equal(verify(synthetic()), 6);
});
for (const [name, change] of Object.entries<(c: any) => void>({
  'wrong app': c => c.package = 'other',
  'inactive plan': c => c.play[0].active = false,
  'wrong period': c => c.play[1].period = 'P1M',
  'missing base': c => c.offerings[3].basePlan = null,
  'unknown slot': c => c.offerings[0].slot = 'other',
  'wrong SOS type': c => c.play[2].type = 'subscription',
  'SOS grants Plus': c => c.offerings[2].familyPlus = true,
  'organization grants direct Plus': c => c.offerings[3].familyPlus = true,
  'mixed audiences': c => c.offerings[2].offering = 'group1',
  'reused package': c => c.offerings[1].packageId = c.offerings[0].packageId,
  'reused product': c => c.offerings[1].basePlan = c.offerings[0].basePlan,
  'duplicate row': c => c.play.push(c.play[0]),
  'missing mapping': c => c.offerings.pop(),
  'unexpected fields': c => c.account = 'fixture',
})) {
  test('Android catalog refuses ' + name, () => {
    const c = synthetic();
    change(c);
    assert.throws(() => verify(c));
  });
}

test('Play copy fits console fields and states Android exceptions in each language', () => {
  for (const locale of ['en-US', 'es-419']) {
    for (const [field, max] of Object.entries({ title: 30, short_description: 80, full_description: 4000, release_notes: 500 })) {
      const copy = readFileSync(`docs/play/${locale}/${field}.txt`, 'utf8').trim();
      assert.ok(copy.length && copy.length <= max, locale + ' ' + field);
      assert.doesNotMatch(copy, /iPhone|App Store|HIPAA|TestFlight/i);
      if (field === 'full_description') {
        assert.match(copy, /Android/);
        assert.match(copy, locale === 'en-US' ? /purchases.*unavailable/ : /compras.*no están disponibles/);
        assert.match(copy, locale === 'en-US' ? /on screen/ : /en pantalla/);
      }
    }
  }
});
