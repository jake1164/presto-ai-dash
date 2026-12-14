"""Cooperative IPv4 DNS for MicroPython's otherwise blocking getaddrinfo.

UDP sockets stay nonblocking and are always closed, including cancellation.
Only the daemon's hostname is queried; credentials never enter a DNS packet.
"""
import asyncio
import os

# The browser demo imports every shared module but has no socket module.
# Import networking only when a real device actually resolves a hostname.
socket = None


def ipv4_address(host):
    if not isinstance(host, str):
        return None
    parts = host.split(".")
    if len(parts) != 4 or any(not p or any(c not in "0123456789" for c in p) for p in parts):
        return None
    if any(len(p) > 3 or int(p) > 255 for p in parts):
        return None
    return ".".join(str(int(p)) for p in parts)


def _hostname(host):
    if not isinstance(host, str):
        raise ValueError("invalid DNS name")
    name = host.rstrip(".").lower()
    if not name or len(name) > 253:
        raise ValueError("invalid DNS name")
    labels = name.split(".")
    allowed = "abcdefghijklmnopqrstuvwxyz0123456789-_"
    if any(not label or len(label) > 63 or any(c not in allowed for c in label)
           for label in labels):
        raise ValueError("invalid DNS name")
    return name


def _name(packet, offset):
    labels, seen, end = [], set(), None
    for _ in range(128):
        if offset >= len(packet) or offset in seen:
            raise ValueError("invalid DNS name")
        seen.add(offset)
        length = packet[offset]
        if length & 0xC0 == 0xC0:
            if offset + 1 >= len(packet):
                raise ValueError("short DNS pointer")
            if end is None:
                end = offset + 2
            offset = ((length & 63) << 8) | packet[offset + 1]
            continue
        if length > 63 or offset + 1 + length > len(packet):
            raise ValueError("short DNS name")
        offset += 1
        if not length:
            return ".".join(labels).lower(), end if end is not None else offset
        labels.append(packet[offset:offset + length].decode("ascii"))
        offset += length
    raise ValueError("DNS name loop")


def _answer(packet, identifier, host, multicast=False):
    import struct
    if len(packet) < 12 or packet[:2] != identifier:
        return None
    flags, questions, answers, authority, additional = struct.unpack(
        ">HHHHH", packet[2:12])
    if not flags & 0x8000 or flags & 0x7800:
        return None
    if flags & 0x020F:
        raise OSError(-2)  # Truncated or negative DNS answer; retry later.
    if questions != 1 and not (multicast and questions == 0):
        raise ValueError("invalid DNS question count")
    offset = 12
    if questions:
        question, offset = _name(packet, offset)
        if (question != host or packet[offset:offset + 4] not in
                (b"\x00\x01\x00\x01", b"\x00\x01\x80\x01")):
            return None
        offset += 4
    records, aliases = {}, {}
    count = answers + authority + additional
    if count > 256:
        raise ValueError("too many DNS records")
    for _ in range(count):
        owner, offset = _name(packet, offset)
        if offset + 10 > len(packet):
            raise ValueError("short DNS record")
        kind, cls, ttl, length = struct.unpack(
            ">HHIH", packet[offset:offset + 10])
        offset += 10
        if offset + length > len(packet):
            raise ValueError("short DNS data")
        if cls & 0x7FFF == 1:
            if kind == 1 and length == 4:
                records[owner] = ".".join(str(b) for b in packet[offset:offset + 4])
            elif kind == 5:
                alias, end = _name(packet, offset)
                if end != offset + length:
                    raise ValueError("invalid DNS alias")
                aliases[owner] = alias
        offset += length
    name = host
    for _ in range(8):
        if name in records:
            return records[name]
        if name not in aliases:
            return name if name != host else None
        name = aliases[name]
    raise ValueError("DNS alias loop")


def _would_block(exc):
    return exc.args and exc.args[0] in (11, 35, 10035)


async def resolve_ipv4(host, server=None, timeout=3, port=53):
    global socket
    address = ipv4_address(host)
    if address is not None:
        return address
    name = _hostname(host)
    multicast = name.endswith(".local")
    if multicast:
        server, port = "224.0.0.251", 5353
    elif ipv4_address(server) in (None, "0.0.0.0"):
        raise OSError(-2)
    else:
        server = ipv4_address(server)
    if socket is None:
        import socket as network_socket
        socket = network_socket

    async def lookup():
        stream = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            stream.setblocking(False)
            current = name
            for _ in range(4):
                identifier = b"\x00\x00" if multicast else os.urandom(2)
                query = (identifier + (b"\x00\x00" if multicast else b"\x01\x00")
                         + b"\x00\x01\x00\x00\x00\x00\x00\x00")
                for label in current.split("."):
                    query += bytes([len(label)]) + label.encode("ascii")
                query += b"\x00\x00\x01" + (b"\x80\x01" if multicast else b"\x00\x01")

                async def receive():
                    while True:
                        try:
                            packet, source = stream.recvfrom(4096)
                        except OSError as exc:
                            if not _would_block(exc):
                                raise
                            await asyncio.sleep(0.02)
                            continue
                        # Unrelated traffic must also yield to touch and WDT.
                        await asyncio.sleep(0)
                        if source[1] != port or (not multicast and source[0] != server):
                            continue
                        answer = _answer(packet, identifier, current, multicast)
                        if answer is not None:
                            return answer

                # UDP can lose either the query or its answer while Wi-Fi is
                # still connected. Retry the same transaction so a late reply
                # remains valid. The outer deadline bounds all retries/aliases.
                for attempt in range(3):
                    while True:
                        try:
                            stream.sendto(query, (server, port))
                            break
                        except OSError as exc:
                            if not _would_block(exc):
                                raise
                            await asyncio.sleep(0.02)
                    try:
                        answer = await asyncio.wait_for(receive(), timeout / 3)
                        break
                    except asyncio.TimeoutError:
                        if attempt == 2:
                            raise
                if ipv4_address(answer) is not None:
                    return answer
                current = _hostname(answer)
            raise OSError(-2)
        finally:
            stream.close()

    return await asyncio.wait_for(lookup(), timeout)
