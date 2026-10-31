// Types for qrcode's encoder module (src/lib/qr.ts imports it directly, without the Node-only package entry).
declare module 'qrcode/lib/core/qrcode' {
  import type { QRCode, QRCodeCreateOptions } from 'qrcode';
  export function create(text: string, options?: QRCodeCreateOptions): QRCode;
}
