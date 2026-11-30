// 7-1번 탭 2.1절 addresses.ts: configPda, issuerPda, assetPda (주소의 재료는 4.1절)
import { getAddressEncoder, getProgramDerivedAddress, type Address } from "@solana/kit";

const enc = new TextEncoder();
const addr = getAddressEncoder();

export async function configPda(programId: Address): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({ programAddress: programId, seeds: [enc.encode("config")] });
  return pda;
}

export async function issuerPda(programId: Address, signer: Address): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({ programAddress: programId, seeds: [enc.encode("issuer"), addr.encode(signer)] });
  return pda;
}

export async function assetPda(programId: Address, holder: Address, idHash: Uint8Array): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({ programAddress: programId, seeds: [enc.encode("asset"), addr.encode(holder), idHash] });
  return pda;
}
