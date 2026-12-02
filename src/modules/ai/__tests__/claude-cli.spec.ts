import { chat, chatWithTools, listModels, parseCliToolCalls, renderCliTranscript } from '../core/helpers/provider-clients';
import { chmodSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tools = [{ name: 'comment', description: 'Komentar', input_schema: { type: 'object' } }];

describe('Claude Code lokal', () => {
  const old = { ...process.env };
  afterEach(() => { process.env = { ...old }; });

  it('menolak bila belum diaktifkan', async () => {
    delete process.env.ENABLE_CLAUDE_CLI;
    await expect(chat({ provider: 'claude-cli' }, 'sonnet', 's', 'p')).rejects.toThrow(/ENABLE_CLAUDE_CLI/);
  });

  it('membaca tool_calls dari teks, termasuk dalam blok kode, dan mengabaikan alat tak dikenal', () => {
    expect(parseCliToolCalls('```json\n{"tool_calls":[{"name":"comment","input":{"text":"hai"}}]}\n```', tools)).toEqual([{ name: 'comment', input: { text: 'hai' } }]);
    expect(parseCliToolCalls('{"tool_calls":[{"name":"hapus_semua","input":{}}]}', tools)).toBeNull();
    expect(parseCliToolCalls('Halo, ini jawaban biasa.', tools)).toBeNull();
    expect(parseCliToolCalls('<invoke name="comment">\n</invoke>\n\n{"tool_calls":[{"name":"comment","input":{"text":"a\nb"}}]}', tools)).toEqual([{ name: 'comment', input: { text: 'a b' } }]);
  });

  it('merender transkrip dengan hasil alat', () => {
    const t = renderCliTranscript([
      { role: 'user', content: 'tolong' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'comment', input: { a: 1 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] },
    ]);
    expect(t).toContain('[Kamu memanggil alat comment]');
    expect(t).toContain('[Hasil alat]\nok');
  });

  it('menjalankan biner, membuang API key, dan memetakan hasil', async () => {
    const bin = join(tmpdir(), `fake-claude-${process.pid}.sh`);
    writeFileSync(bin, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2.0; exit 0; fi\ncat >/dev/null\nif [ -n "$ANTHROPIC_API_KEY" ]; then echo "{\\"is_error\\":true,\\"result\\":\\"KEY BOCOR\\"}"; exit 0; fi\necho \'{"result":"{\\"tool_calls\\":[{\\"name\\":\\"comment\\",\\"input\\":{\\"text\\":\\"hai\\"}}]}","usage":{"input_tokens":3,"output_tokens":5}}\'\n');
    chmodSync(bin, 0o755);
    process.env.ENABLE_CLAUDE_CLI = 'true';
    process.env.CLAUDE_CLI_PATH = bin;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-rahasia';
    expect(await listModels({ provider: 'claude-cli' })).toEqual(['sonnet', 'opus', 'haiku']);
    const turn = await chatWithTools({ provider: 'claude-cli' }, 'sonnet', 'sys', [{ role: 'user', content: 'halo' }], tools);
    expect(turn.stopReason).toBe('tool_use');
    expect(turn.content[0]).toMatchObject({ type: 'tool_use', name: 'comment', input: { text: 'hai' } });
    expect(turn.tokensOut).toBe(5);
  });
});

describe('parseCliToolCalls format XML', () => {
  it('membaca <invoke> dengan parameter bertipe angka', () => {
    const t = [{ name: 'comment_ticket', description: '', input_schema: { properties: { key: { type: 'string' }, n: { type: 'number' } } } }];
    const out = parseCliToolCalls('<invoke name="comment_ticket">\n<parameter name="key">ARB-1</parameter>\n<parameter name="n">5</parameter>\n</invoke>', t as never);
    expect(out).toEqual([{ name: 'comment_ticket', input: { key: 'ARB-1', n: 5 } }]);
  });
});
