import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '@common/prisma/prisma.service';
import { AiProvidersService } from '@modules/ai/ai-providers.service';
import { CLAUDE_CLI_MODELS } from '@modules/ai/core/helpers/provider-clients';
import { JwtPayload } from '@modules/auth/core/interfaces/jwt-payload.interface';
import { AGENT_ROSTER } from './agent-roster';
import { OrganizationService } from './organization.service';

/**
 * Memasang penyedia "Claude Code (lokal)" dan agent tetap, satu kali, saat ENABLE_CLAUDE_CLI=true.
 * Setelah penyedia terpasang, bagian ini tidak menyentuh apa pun lagi: agent yang diubah atau dihapus tidak dibuat ulang.
 * Untuk memasang ulang, hapus baris penyedia "claude-cli" di tabel ai_providers.
 */
@Injectable()
export class AgentRosterService implements OnApplicationBootstrap {
  private readonly log = new Logger(AgentRosterService.name);

  constructor(
    private prisma: PrismaService,
    private org: OrganizationService,
    private ai: AiProvidersService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.ENABLE_CLAUDE_CLI !== 'true') return;
    // Di latar belakang: pembuatan kepribadian memanggil model dan tidak boleh menahan server menyala.
    void this.seed().catch((e) => this.log.error(`Gagal memasang agent tetap: ${(e as Error).message}`));
  }

  async seed() {
    if (await this.prisma.aiProvider.findUnique({ where: { provider: 'claude-cli' } })) return;
    const owner = await this.prisma.user.findFirst({ where: { kind: 'human', deleted_at: null, position: { name: 'Owner' } }, orderBy: { id: 'asc' }, include: { position: true } });
    if (!owner) {
      this.log.warn('Belum ada Owner, agent tetap dipasang pada start berikutnya.');
      return;
    }
    await this.prisma.aiProvider.create({
      data: { provider: 'claude-cli', key_hint: '', models: CLAUDE_CLI_MODELS, status: 'terhubung', last_tested_at: new Date(), added_by: owner.id },
    });
    const actor = { userId: owner.id, username: owner.username, positionName: 'Owner' } as unknown as JwtPayload;
    for (const a of AGENT_ROSTER) {
      if (await this.prisma.user.findUnique({ where: { username: a.username }, select: { id: true } })) continue;
      await this.org.createAgent(actor, {
        username: a.username, name: a.name, role: a.role, provider: 'claude-cli', modelId: a.modelId, model: a.modelId[0].toUpperCase() + a.modelId.slice(1),
        description: a.description, skills: a.skills, budget: 0, supervisorId: owner.username,
      } as never);
      this.log.log(`Agent ${a.name} (${a.role}) dipasang`);
    }
  }
}
