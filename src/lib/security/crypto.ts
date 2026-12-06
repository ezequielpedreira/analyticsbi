import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { TokenSet } from "@/lib/domain/types";

/**
 * Criptografia AES-256-GCM para tokens Microsoft e verifiers PKCE.
 * Chave: TOKEN_ENCRYPTION_KEY (32 bytes em base64). Nunca armazenada no banco.
 * Formato: base64(iv[12] | tag[16] | ciphertext).
 */
export class TokenVault {
  private readonly key: Buffer;

  constructor(base64Key: string) {
    const key = Buffer.from(base64Key, "base64");
    if (key.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY deve ter 32 bytes em base64");
    this.key = key;
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
  }

  decrypt(payload: string): string {
    const buf = Buffer.from(payload, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.key, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
  }

  sealTokens(t: TokenSet): string { return this.encrypt(JSON.stringify(t)); }
  openTokens(cipher: string): TokenSet { return JSON.parse(this.decrypt(cipher)) as TokenSet; }
}

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a); const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
