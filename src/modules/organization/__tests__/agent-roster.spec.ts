import { AgentRosterService } from '../agent-roster.service';
import { AGENT_ROSTER } from '../agent-roster';

function make(existingProvider: boolean, olds: any[] = []) {
  const created: string[] = [];
  const prisma: any = {
    aiProvider: { findUnique: jest.fn().mockResolvedValue(existingProvider ? { id: 1 } : null), create: jest.fn().mockResolvedValue({}) },
    agentProfile: { findMany: jest.fn().mockResolvedValue(olds), update: jest.fn().mockResolvedValue({}) },
    user: {
      findFirst: jest.fn().mockResolvedValue({ id: 1, username: 'bhagas' }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
  const org: any = { createAgent: jest.fn(async (_a: unknown, dto: any) => { created.push(dto.username); }) };
  return { svc: new AgentRosterService(prisma, org, {} as any), prisma, org, created };
}

describe('AgentRosterService', () => {
  it('daftar tetap: 6 agent, username unik, model valid', () => {
    expect(AGENT_ROSTER).toHaveLength(6);
    expect(new Set(AGENT_ROSTER.map((a) => a.username)).size).toBe(6);
    expect(AGENT_ROSTER.every((a) => ['opus', 'sonnet', 'haiku'].includes(a.modelId))).toBe(true);
  });

  it('memasang penyedia dan semua agent sekali', async () => {
    const { svc, prisma, created } = make(false);
    await svc.seed();
    expect(prisma.aiProvider.create).toHaveBeenCalledTimes(1);
    expect(created).toEqual(AGENT_ROSTER.map((a) => a.username));
  });

  it('tidak membuat ulang bila penyedia sudah terpasang', async () => {
    const { svc, org } = make(true);
    await svc.seed();
    expect(org.createAgent).not.toHaveBeenCalled();
  });

  it('memindahkan agent lama ke Claude Code walau penyedia sudah ada, tanpa membuat agent baru', async () => {
    const { svc, prisma, org } = make(true, [{ user_id: 7, model_id: 'claude-opus-5-5', model: 'Claude Opus 5.5' }, { user_id: 8, model_id: 'gemini-2.5-flash', model: 'Gemini' }, { user_id: 9, model_id: 'x', model: 'y' }]);
    await svc.seed();
    const set = prisma.agentProfile.update.mock.calls.map((c: any[]) => [c[0].where.user_id, c[0].data.model_id]);
    expect(set).toEqual([[7, 'opus'], [8, 'haiku'], [9, 'sonnet']]);
    expect(org.createAgent).not.toHaveBeenCalled();
  });

  it('tidak berjalan saat ENABLE_CLAUDE_CLI tidak aktif', async () => {
    delete process.env.ENABLE_CLAUDE_CLI;
    const { svc, prisma } = make(false);
    svc.onApplicationBootstrap();
    await new Promise((r) => setTimeout(r, 10));
    expect(prisma.aiProvider.findUnique).not.toHaveBeenCalled();
  });
});
