/**
 * Mengatur ulang password SEMUA akun manusia ke satu password yang sama, lalu mengeluarkan semua sesi login.
 *
 *   RESET_PASSWORD='password123' npm run prisma:reset-passwords
 *
 * Opsional: MUST_CHANGE=false agar tidak dipaksa ganti password saat masuk (default: dipaksa ganti).
 * Agent tidak disentuh (tidak punya password).
 */
import * as dotenv from 'dotenv';
dotenv.config();

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PasswordUtil } from '../../src/common/utils/password.util';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool as any) });

async function main() {
  const plain = process.env.RESET_PASSWORD;
  if (!plain) throw new Error('Isi RESET_PASSWORD.');
  const mustChange = process.env.MUST_CHANGE !== 'false';
  const hash = await PasswordUtil.hash(plain);
  const r = await prisma.user.updateMany({
    where: { kind: 'human', password: { not: null } },
    data: { password: hash, must_change_password: mustChange, failed_logins: 0, locked_until: null, token_version: { increment: 1 } },
  });
  console.log(`Password ${r.count} akun manusia diatur ulang. Wajib ganti saat masuk: ${mustChange ? 'ya' : 'tidak'}.`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(async () => { await prisma.$disconnect(); await pool.end(); });
