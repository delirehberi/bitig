const OCTET_MAX = 255;

/** Inclusive bounds of one IPv4 octet. */
type OctetRange = readonly [min: number, max: number];

/** Private and reserved IPv4 blocks, as bounds for the leading octets. */
const RESERVED_IPV4_BLOCKS: readonly (readonly OctetRange[])[] = [
  // 0.0.0.0/8 (unspecified / current network)
  [[0, 0]],
  // 10.0.0.0/8 (private RFC 1918)
  [[10, 10]],
  // 100.64.0.0/10 (Carrier-Grade NAT RFC 6598 / Tailscale)
  [
    [100, 100],
    [64, 127],
  ],
  // 127.0.0.0/8 (loopback)
  [[127, 127]],
  // 169.254.0.0/16 (link-local / cloud metadata)
  [
    [169, 169],
    [254, 254],
  ],
  // 172.16.0.0/12 (private RFC 1918)
  [
    [172, 172],
    [16, 31],
  ],
  // 192.0.0.0/24 and 192.0.2.0/24 (IETF / TEST-NET-1)
  [
    [192, 192],
    [0, 0],
    [0, 0],
  ],
  [
    [192, 192],
    [0, 0],
    [2, 2],
  ],
  // 192.168.0.0/16 (private RFC 1918)
  [
    [192, 192],
    [168, 168],
  ],
  // 198.18.0.0/15 (benchmarking) and 198.51.100.0/24 (TEST-NET-2)
  [
    [198, 198],
    [18, 19],
  ],
  [
    [198, 198],
    [51, 51],
    [100, 100],
  ],
  // 203.0.113.0/24 (TEST-NET-3)
  [
    [203, 203],
    [0, 0],
    [113, 113],
  ],
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved / broadcast)
  [[224, OCTET_MAX]],
];

const INTERNAL_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".localdomain",
  ".lan",
  ".corp",
  ".intranet",
] as const;

const IPV6_LOOPBACK_OR_UNSPECIFIED: ReadonlySet<string> = new Set(["::1", "::", "0:0:0:0:0:0:0:1", "0:0:0:0:0:0:0:0"]);
const IPV4_MAPPED_PREFIX = "::ffff:";

/** The four numbers of a dotted IPv4 literal. They can be above 255. */
function parseDottedIpv4(host: string): number[] | undefined {
  return /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
}

function isPrivateOrReservedIpv4(octets: readonly number[]): boolean {
  if (octets.some((octet) => octet > OCTET_MAX)) return true;
  return RESERVED_IPV4_BLOCKS.some((block) =>
    block.every(([min, max], index) => {
      const octet = octets[index];
      return octet !== undefined && octet >= min && octet <= max;
    }),
  );
}

/** `suffix` is the part after `::ffff:`, as `a.b.c.d` or `xxxx:yyyy`. Anything else is refused. */
function isPrivateMappedIpv4(suffix: string): boolean {
  const dotted = parseDottedIpv4(suffix);
  if (dotted) return isPrivateOrReservedIpv4(dotted);

  const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(suffix);
  if (!hexPair) return true;
  return isPrivateOrReservedIpv4(
    hexPair.slice(1).flatMap((group) => {
      const value = Number.parseInt(group, 16);
      return [(value >> 8) & 0xff, value & 0xff];
    }),
  );
}

function isPrivateIpv6(host: string): boolean {
  const address = host.split("%")[0] ?? host;
  if (IPV6_LOOPBACK_OR_UNSPECIFIED.has(address)) return true;
  // Unique local fc00::/7 (fc.. or fd..), link-local fe80::/10 (fe8.. - feb..), multicast ff00::/8
  if (/^(?:fc|fd|fe[89ab]|ff)[0-9a-f]{0,2}:/i.test(address)) return true;
  return address.startsWith(IPV4_MAPPED_PREFIX) && isPrivateMappedIpv4(address.slice(IPV4_MAPPED_PREFIX.length));
}

export function isPrivateOrLoopbackHost(rawHostname: string): boolean {
  const host = rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!host || host === "localhost") return true;
  if (INTERNAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  if (host.includes(":")) return isPrivateIpv6(host);

  const ipv4 = parseDottedIpv4(host);
  if (ipv4) return isPrivateOrReservedIpv4(ipv4);

  // Reject single-label hostnames (e.g. "metadata", "redis") or numeric TLDs
  return !host.includes(".") || /\.\d+$/.test(host);
}
