import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '@common/prisma/prisma.service';
import { AiProvidersService } from '@modules/ai/ai-providers.service';
import { CLAUDE_CLI_MODELS } from '@modules/ai/core/helpers/provider-clients';
import { JwtPayload } from '@modules/auth/core/interfaces/jwt-payload.interface';
import { AGENT_ROSTER } from './agent-roster';
import { OrganizationService } from './organization.service';

/**
 * Memasang penyedia "Claude Code (lokal)" dan agent tetap, satu kali, saat ENABLE_CLAUDE_CLI=true.
 * 6 agent tetap dibuat sekali (saat penyedia belum ada); agent yang dihapus tidak dibuat ulang.
 * Agent yang masih memakai penyedia lain dipindah ke Claude Code pada setiap start.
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
    const exists = await this.prisma.aiProvider.findUnique({ where: { provider: 'claude-cli' } });
    const owner = exists ? null : await this.prisma.user.findFirst({ where: { kind: 'human', deleted_at: null, position: { name: 'Owner' } }, orderBy: { id: 'asc' } });
    if (!exists) {
      if (!owner) {
        this.log.warn('Belum ada Owner, agent tetap dipasang pada start berikutnya.');
        return;
      }
      await this.prisma.aiProvider.create({
        data: { provider: 'claude-cli', key_hint: '', models: CLAUDE_CLI_MODELS, status: 'terhubung', last_tested_at: new Date(), added_by: owner.id },
      });
    }
    // Selama mode ini aktif, setiap start memindahkan agent yang masih memakai penyedia lain (API key) ke Claude Code.
    // Modelnya dipilih dari nama model lama.
    const olds = await this.prisma.agentProfile.findMany({ where: { provider: { not: 'claude-cli' }, user: { deleted_at: null } }, select: { user_id: true, model_id: true, model: true } });
    for (const o of olds) {
      const name = `${o.model_id ?? ''} ${o.model ?? ''}`.toLowerCase();
      const modelId = name.includes('opus') ? 'opus' : name.includes('haiku') || name.includes('flash') ? 'haiku' : 'sonnet';
      await this.prisma.agentProfile.update({ where: { user_id: o.user_id }, data: { provider: 'claude-cli', model_id: modelId, model: modelId[0].toUpperCase() + modelId.slice(1) } });
    }
    if (olds.length) this.log.log(`${olds.length} agent dipindah ke Claude Code`);
    if (!owner) return;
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
