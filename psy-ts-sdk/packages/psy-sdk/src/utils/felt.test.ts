import { bytes33ToPublicKeyFelts, publicKeyFeltsToBytes33 } from './felt';
const x = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
for (const prefix of ['02', '03']) {
  test(`compressed public key ${prefix} round-trips through little-endian limbs and offset views`, () => {
    const point = Uint8Array.from(Buffer.from(prefix + x, 'hex'));
    const expected = [BigInt(point[0]), ...Array.from({ length: 8 }, (_, i) => BigInt(Buffer.from(point).readUInt32LE(1 + 4 * i)))];
    expect(bytes33ToPublicKeyFelts(point)).toEqual(expected);
    expect(publicKeyFeltsToBytes33(expected)).toEqual(point);
    const padded = new Uint8Array(80).fill(0xa5);
    padded.set(point, 13);
    expect(bytes33ToPublicKeyFelts(padded.subarray(13, 46))).toEqual(expected);
    expect(padded[12]).toBe(0xa5);
    expect(padded[46]).toBe(0xa5);
  });
}
test('invalid lengths, prefixes and limb overflow are rejected without truncation', () => {
  for (const bytes of [new Uint8Array(), new Uint8Array(32), new Uint8Array(34), new Uint8Array(33)]) {
    expect(() => bytes33ToPublicKeyFelts(bytes)).toThrow();
  }
  for (const limbs of [[], [2n, ...Array(7).fill(0n)], [4n, ...Array(8).fill(0n)], [2n, -1n, ...Array(7).fill(0n)], [2n, 0x100000000n, ...Array(7).fill(0n)]]) {
    expect(() => publicKeyFeltsToBytes33(limbs)).toThrow();
  }
});
