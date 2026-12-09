import { BlockList, isIP } from "node:net";

const prohibited = new BlockList();
const publicIpv6Space = new BlockList();
publicIpv6Space.addSubnet("2000::", 3, "ipv6");

// Exclude special-purpose networks and the Azure platform virtual IP.
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["168.63.129.16", 32],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  prohibited.addSubnet(network, prefix);

for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["2620:4f:8000::", 48],
  ["3fff::", 20],
] as const)
  prohibited.addSubnet(network, prefix, "ipv6");

export function isPublicImageAddress(address: string): boolean {
  if (address.includes("%")) return false;
  const family = isIP(address);
  if (family === 4) return !prohibited.check(address);
  return (
    family === 6 &&
    publicIpv6Space.check(address, "ipv6") &&
    !prohibited.check(address, "ipv6")
  );
}
