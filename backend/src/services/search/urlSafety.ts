// Keeps page fetches on the public internet. The addresses come from user input and from search results, while MongoDB,
// SearXNG and cloud metadata services sit on internal addresses that often need no password.
import { lookup as dnsLookup } from "dns/promises";
import { BlockList, isIP } from "net";

const MAX_REDIRECTS = 5;

const INTERNAL = new BlockList();
for (const [network, prefix] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) INTERNAL.addSubnet(network, prefix, "ipv4");
// The last two carry an IPv4 address inside an IPv6 one, which could be an internal address in disguise.
for (const [network, prefix] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2002::", 16]] as const) {
    INTERNAL.addSubnet(network, prefix, "ipv6");
}
// IPv4 addresses written as IPv6. A list of its own, because BlockList also applies this rule to every plain IPv4 address.
const IPV4_MAPPED = new BlockList();
IPV4_MAPPED.addSubnet("::ffff:0:0", 96, "ipv6");

export function isPublicAddress(address: string): boolean {
    const version = isIP(address);
    if (version === 4) return !INTERNAL.check(address, "ipv4");
    return version === 6 && !INTERNAL.check(address, "ipv6") && !IPV4_MAPPED.check(address, "ipv6");
}

const hostOf = (url: URL): string => url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

/** A first check on the address as written. A public name can still point inside, so safeFetch also checks what it resolves to. */
export function isFetchableUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
        const host = hostOf(parsed);
        if (isIP(host)) return isPublicAddress(host);
        return host !== "localhost" && !/\.(localhost|local|internal)$/.test(host);
    } catch {
        return false;
    }
}

export type ResolveHost = (host: string) => Promise<string[]>;

const resolveHost: ResolveHost = async (host) => (await dnsLookup(host, { all: true })).map((a) => a.address);

async function assertPublic(url: string, resolve: ResolveHost): Promise<void> {
    if (!isFetchableUrl(url)) throw new Error("URL is not a public http(s) address");
    const host = hostOf(new URL(url));
    if (isIP(host)) return;
    const addresses = await resolve(host);
    if (addresses.length === 0 || !addresses.every(isPublicAddress)) throw new Error("URL is not a public http(s) address");
}

/**
 * fetch() for untrusted addresses: every redirect is checked like the first address. The name is resolved here and again
 * by fetch, so a DNS server that changes its answer in between is not covered; a deployed server should also block
 * outgoing traffic to internal networks.
 */
export async function safeFetch(url: string, init: RequestInit, deps: { fetchFn?: typeof fetch; resolve?: ResolveHost } = {}): Promise<Response> {
    const fetchFn = deps.fetchFn ?? fetch;
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        await assertPublic(current, deps.resolve ?? resolveHost);
        const response = await fetchFn(current, { ...init, redirect: "manual" });
        const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
        if (!location) return response;
        await response.body?.cancel();
        current = new URL(location, current).toString();
    }
    throw new Error(`Too many redirects from ${new URL(url).hostname}`);
}
