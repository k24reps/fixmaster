import { describe, expect, it } from 'vitest';
import modalRaw from './OperatorActionModal.tsx?raw';

// Checkout Windows (core.autocrlf) memberi CRLF pada ?raw.
const modal = modalRaw.replace(/\r\n/g, '\n');

/**
 * Isi saldo dengan referensi yang sudah pernah dicatat dianggap retry oleh server:
 * saldo tidak bertambah dan tidak ada galat. Logika murninya diuji di billing.test.ts;
 * di sini yang dikunci: modal memeriksanya SEBELUM menyebut isi saldo berhasil.
 */
describe('isi saldo operator: referensi lama tidak berpura-pura berhasil', () => {
  it('memeriksa topupApplied sesudah RPC dan sebelum pesan sukses', () => {
    const call = modal.indexOf('const after = await adminTopupUnits(');
    const guard = modal.indexOf('if (!topupApplied(org.unitBalance, after))');
    const success = modal.indexOf('successMessage = `Isi saldo ${org.name} dicatat');
    expect(call).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(call);
    expect(success).toBeGreaterThan(guard);
  });

  it('pesan menyebut saldo yang tetap, referensinya, dan jalan keluarnya; dialog tetap terbuka', () => {
    const block = modal.slice(modal.indexOf('if (!topupApplied('), modal.indexOf('successMessage = `Isi saldo'));
    expect(block).toContain('Saldo tidak bertambah (tetap ${after} unit)');
    expect(block).toContain('referensi "${reference.trim()}" sudah pernah dicatat');
    expect(block).toContain('isi referensi yang berbeda');
    expect(block).toContain('setErr(');
    expect(block).toContain('setBusy(false);');
    expect(block).toContain('return;');
  });
});
