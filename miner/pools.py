"""Monero pool presets and wallet address checks."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

CUSTOM_ID = "custom"
CUSTOM_CHOICE = "Custom pool…"

# Monero uses the Bitcoin base58 alphabet (no 0, O, I or l).
BASE58 = set("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz")


@dataclass(frozen=True)
class Pool:
    id: str
    name: str
    host: str
    port: int
    tls: bool

    @property
    def endpoint(self) -> str:
        return f"{self.host}:{self.port}"


# Endpoints as published by each pool. The "Custom pool" option accepts anything.
POOLS: tuple[Pool, ...] = (
    Pool("supportxmr", "SupportXMR (3333)", "pool.supportxmr.com", 3333, False),
    Pool("moneroocean", "MoneroOcean (10128)", "gulf.moneroocean.stream", 10128, False),
    Pool("hashvault", "HashVault TLS (443)", "pool.hashvault.pro", 443, True),
    Pool("nanopool", "Nanopool EU TLS (10343)", "xmr-eu1.nanopool.org", 10343, True),
)


def pool_choices() -> list[str]:
    return [p.name for p in POOLS] + [CUSTOM_CHOICE]


def choice_for_id(pool_id: str) -> str:
    for pool in POOLS:
        if pool.id == pool_id:
            return pool.name
    return CUSTOM_CHOICE


def id_for_choice(choice: str) -> str:
    for pool in POOLS:
        if pool.name == choice:
            return pool.id
    return CUSTOM_ID


def parse_custom(text: str, tls: bool = False) -> Optional[Pool]:
    """Turn "host:port" (optionally stratum+tcp:// prefixed) into a Pool."""
    value = (text or "").strip()
    if not value:
        return None
    if "://" in value:
        value = value.split("://", 1)[1]
    host, _, port = value.rpartition(":")
    host = host.strip()
    if not host or not port.isdigit():
        return None
    port_number = int(port)
    if not 0 < port_number < 65536:
        return None
    return Pool(CUSTOM_ID, "Custom pool", host, port_number, bool(tls))


def resolve_pool(pool_id: str, custom_pool: str = "", custom_tls: bool = False) -> Optional[Pool]:
    if pool_id == CUSTOM_ID:
        return parse_custom(custom_pool, custom_tls)
    for pool in POOLS:
        if pool.id == pool_id:
            return pool
    return None


def pool_from_settings(settings) -> Optional[Pool]:
    return resolve_pool(settings.pool_id, settings.custom_pool, settings.custom_tls)


def validate_address(address: str) -> tuple[bool, str]:
    """Length/prefix/alphabet check for a Monero receiving address."""
    addr = (address or "").strip()
    if not addr:
        return False, "Enter your Monero wallet address first."
    bad = sorted({c for c in addr if c not in BASE58})
    if bad:
        return False, f"A Monero address never contains: {' '.join(bad)}"
    if len(addr) == 106:
        if addr.startswith("4"):
            return True, "Integrated address (106 characters)."
        return False, "An integrated address (106 characters) must start with 4."
    if len(addr) != 95:
        return (
            False,
            f"A Monero address is 95 characters (106 for an integrated address); yours is {len(addr)}.",
        )
    if addr[0] not in "48":
        return False, "A Monero address starts with 4 (standard) or 8 (subaddress)."
    return True, "Address format looks right."
