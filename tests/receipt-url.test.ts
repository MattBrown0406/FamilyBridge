// A receipt is a path in the family's receipts folder (signed URL) or, in the demo only, a photo picked on this phone.
// An outside address a member saved in receipt_path is neither shown nor opened as their receipt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const signed: string[] = [];
const receipts = loadModule('src/lib/receipts.ts', {
  'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' } }, 'react-native': { Platform: { OS: 'ios' } }, '@/lib/webImagePick': { pickWebImages: async () => [] },
  '@/lib/supabase': { supabase: { storage: { from: (b: string) => ({ createSignedUrl: async (p: string) => (signed.push(`${b}:${p}`), { data: { signedUrl: `https://proj.supabase.co/sign/${p}` } }) }) } } },
});

test('synced: only a storage path in this family\'s folder gets a signed URL; addresses show nothing', async () => {
  const synced = { demo: false, familyId: 'fam1' };
  assert.equal(await receipts.receiptUrl('fam1/req1-1700000000000.jpg', synced), 'https://proj.supabase.co/sign/fam1/req1-1700000000000.jpg');
  assert.deepEqual(signed, ['receipts:fam1/req1-1700000000000.jpg']);
  for (const bad of ['https://evil.example/receipt.jpg', 'http://x/y', 'javascript:alert(1)', 'data:image/png;base64,AA', 'file:///etc/passwd', 'blob:https://x/1',
    'fam2/req1.jpg', '../fam1/x.jpg', 'fam1/../fam2/x.jpg', '/fam1/x.jpg', 'fam1', 'fam1/', 'fam1\\x.jpg', '']) {
    assert.equal(await receipts.receiptUrl(bad, synced), null, bad);
    assert.equal(receipts.receiptShown(bad, synced), false, bad);
  }
  assert.equal(signed.length, 1, 'nothing else was signed');
});

test('demo: a photo picked on this phone is shown as-is; a web address is not', async () => {
  const demo = { demo: true, familyId: 'demo-family-carter' };
  for (const ok of ['file:///var/mobile/cache/p.jpg', 'content://media/1', 'blob:http://localhost:8081/abc', 'data:image/jpeg;base64,AA']) assert.equal(await receipts.receiptUrl(ok, demo), ok);
  assert.equal(await receipts.receiptUrl('https://evil.example/r.jpg', demo), null);
  assert.equal(receipts.receiptShown(undefined, demo), false);
});
