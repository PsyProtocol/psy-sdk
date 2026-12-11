import { RealmEdgeRpcProvider } from './client';
import { RpcProvider } from '../rpc-provider/provider';
const hex = (value: bigint) => value.toString(16).padStart(16, '0');
test('slot reads retain every limb beyond the safe Number boundary', async () => {
  const values = [9007199254740993n, 9007199254740992n, 9007199254740991n, 0n];
  const client = { sendRequest: async () => ({statusCode: 200, body: JSON.stringify({jsonrpc:'2.0',id:'1',result:[...values].reverse().map(hex).join('')})}) };
  const provider = new RealmEdgeRpcProvider('https://qa.invalid', client);
  expect(await provider.getSlotValue(1n, 1n, 0n, 0n)).toBe(values[0]);
  expect(await provider.getSlotValues(1n, 1n, 0n, [0n, 1n, 2n, 3n])).toEqual([values[0], values[1], Number.MAX_SAFE_INTEGER, 0]);
});
test.each([[9007199254740993n, 9007199254740992n], [9007199254740991n, 9007199254740990n], [1001n,1000n], [0n,0n]])('balance and claim amount stay exact for %s minus %s through HTTP', async (sent, claimed) => {
  const previous = globalThis.fetch;
  globalThis.fetch = jest.fn(async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    const user = String(request.params[1]);
    const slot = String(request.params[3]);
    const result = user === '2' ? '0'.repeat(32) + hex(sent) + '0'.repeat(16) : '0'.repeat(48) + hex(slot === '0' ? sent : claimed);
    return new Response(JSON.stringify({jsonrpc:'2.0',id:request.id,result}), {status:200});
  }) as typeof fetch;
  try {
    const provider = new RpcProvider([], [{id:0,rpc_url:['https://qa.invalid']}], 1048576);
    expect(await provider.getPsyBalance(1n,1n)).toBe(sent);
    expect(await provider.getLastClaimCheckpointId(1n,2n)).toBe(sent);
    expect(await provider.getClaimAmount(1n,1n,2n)).toBe(sent - claimed);
  } finally { globalThis.fetch = previous; }
});

test('malformed state leaves fail rather than becoming a balance', async () => {
  for (const result of ['', '1'.repeat(33), 'z'.repeat(64)]) {
    const client = {sendRequest: async () => ({statusCode:200, body:JSON.stringify({jsonrpc:'2.0',id:'1',result})})};
    const provider = new RealmEdgeRpcProvider('https://qa.invalid',client);
    await expect(provider.getSlotValue(1n,1n,0n,3n)).rejects.toThrow('Invalid contract state leaf hash');
  }
});

test('public balance, checkpoint and claim readers all reject incomplete upstream leaves', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({
    jsonrpc: '2.0', id: '1', result: '0'.repeat(63),
  }), {status:200})) as typeof fetch;
  try {
    const provider = new RpcProvider([], [{id:0,rpc_url:['https://qa.invalid']}], 1048576);
    await expect(provider.getPsyBalance(1n,1n)).rejects.toThrow('Invalid contract state leaf hash');
    await expect(provider.getLastClaimCheckpointId(1n,1n)).rejects.toThrow('Invalid contract state leaf hash');
    await expect(provider.getClaimAmount(1n,1n,2n)).rejects.toThrow('Invalid contract state leaf hash');
  } finally { globalThis.fetch = previous; }
});

test("state words preserve all 64 bits and keep small values as numbers", async () => {
    const provider = new RealmEdgeRpcProvider("http://localhost");
    const leaf = "ffffffff000000000020000000000001001fffffffffffff000000000000002a";
    const read = jest.spyOn(provider, "getUserContractStateTreeLeafHash").mockResolvedValue(leaf);
    await expect(provider.getSlotValues(3, 4, 5, [4, 5, 6, 7])).resolves.toEqual([
        42, Number.MAX_SAFE_INTEGER, 9007199254740993n, 0xffffffff00000000n,
    ]);
    expect(read.mock.calls).toEqual(Array(4).fill([3, 4, 5, 1n]));
});
