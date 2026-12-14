"""DNS loss must yield to the UI and close sockets instead of resetting it."""
import asyncio
import importlib.util
from pathlib import Path
import socket
import struct
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import presto_path  # noqa: F401
import dnslookup as dns
import net


def sockets(**kwargs):
    # Do not replace socket.socket globally: Windows' asyncio loop uses that
    # class for isinstance checks while these cooperative tests are running.
    return SimpleNamespace(AF_INET=socket.AF_INET, SOCK_DGRAM=socket.SOCK_DGRAM,
                           socket=Mock(**kwargs))


def name(value):
    return b"".join(bytes([len(p)]) + p.encode() for p in value.split(".")) + b"\x00"


def question(value="daemon.test", identifier=b"ab"):
    return identifier + b"\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00" + name(value) + b"\x00\x01\x00\x01"


def record(owner=b"\xc0\x0c", kind=1, data=b"\x7f\x00\x00\x01"):
    return owner + struct.pack(">HHIH", kind, 1, 60, len(data)) + data


def reply(query, records=None, flags=0x8180):
    records = [record()] if records is None else records
    return query[:2] + struct.pack(">HHHHH", flags, 1, len(records), 0, 0) + query[12:] + b"".join(records)


class DnsPacketTests(unittest.TestCase):
    def test_compressed_name_and_address(self):
        self.assertEqual(dns._answer(reply(question()), b"ab", "daemon.test"), "127.0.0.1")

    def test_unrelated_id_question_and_record_are_not_accepted(self):
        self.assertIsNone(dns._answer(reply(question()), b"zz", "daemon.test"))
        self.assertIsNone(dns._answer(reply(question("other.test")), b"ab", "daemon.test"))
        self.assertIsNone(dns._answer(reply(question(), [record(name("other.test"))]), b"ab", "daemon.test"))

    def test_alias_chain_can_use_an_address_in_the_same_answer(self):
        records = [record(kind=5, data=name("target.test")), record(name("target.test"))]
        self.assertEqual(dns._answer(reply(question(), records), b"ab", "daemon.test"), "127.0.0.1")

    def test_alias_without_address_requests_a_followup(self):
        answer = reply(question(), [record(kind=5, data=name("target.test"))])
        self.assertEqual(dns._answer(answer, b"ab", "daemon.test"), "target.test")

    def test_negative_and_truncated_responses_fail_safely(self):
        for flags in (0x8183, 0x8380):
            with self.assertRaises(OSError):
                dns._answer(reply(question(), flags=flags), b"ab", "daemon.test")

    def test_pointer_loops_and_truncated_records_are_bounded(self):
        malformed = b"ab\x81\x80\x00\x01\x00\x00\x00\x00\x00\x00\xc0\x0c"
        with self.assertRaises(ValueError):
            dns._answer(malformed, b"ab", "daemon.test")
        with self.assertRaises(ValueError):
            dns._answer(reply(question())[:-1], b"ab", "daemon.test")


class DnsLookupTests(unittest.IsolatedAsyncioTestCase):
    async def test_dns_failure_does_not_become_a_tls_security_rejection(self):
        spec = importlib.util.spec_from_file_location("dns_device_main", Path(presto_path.PRESTO_DIR) / "main.py")
        module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"config": SimpleNamespace()}):
            spec.loader.exec_module(module)
        with patch.dict(sys.modules, {"network": SimpleNamespace(ipconfig=lambda key: "192.0.2.53")}):
            for failure in (OSError(-2), ValueError("bad DNS packet")):
                with patch.object(dns, "resolve_ipv4", AsyncMock(side_effect=failure)):
                    with self.assertRaises(OSError) as caught:
                        await module._resolve_daemon_host("daemon.test")
                    self.assertEqual(module._manifest_error(caught.exception), "connection_lost")

    async def server(self, respond):
        class Server(asyncio.DatagramProtocol):
            def connection_made(self, transport):
                self.transport = transport
            def datagram_received(self, packet, address):
                respond(self.transport, packet, address)
        transport, _ = await asyncio.get_running_loop().create_datagram_endpoint(
            Server, local_addr=("127.0.0.1", 0))
        self.addCleanup(transport.close)
        return transport.get_extra_info("sockname")[1]

    async def test_real_udp_lookup_ignores_wrong_transaction_and_recovers(self):
        def respond(transport, query, address):
            transport.sendto(b"zz" + reply(query)[2:], address)
            transport.sendto(reply(query), address)
        port = await self.server(respond)
        self.assertEqual(await dns.resolve_ipv4("daemon.test", "127.0.0.1", port=port), "127.0.0.1")

    async def test_lost_queries_recover_within_the_original_deadline(self):
        queries = []
        def respond(transport, query, address):
            queries.append(query)
            if len(queries) == 3:
                transport.sendto(reply(query), address)
        port = await self.server(respond)
        started = asyncio.get_running_loop().time()
        self.assertEqual(await dns.resolve_ipv4(
            "daemon.test", "127.0.0.1", timeout=.6, port=port), "127.0.0.1")
        self.assertEqual(len(queries), 3)
        self.assertEqual(queries, [queries[0]] * 3)
        self.assertLess(asyncio.get_running_loop().time() - started, .6)

    async def test_missing_dns_yields_and_closes_the_socket(self):
        port = await self.server(lambda *args: None)
        raw = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        tracked = Mock(wraps=raw)
        ticks = []
        async def ui():
            while True:
                ticks.append(1)
                await asyncio.sleep(.005)
        task = asyncio.create_task(ui())
        try:
            with patch.object(dns, "socket", sockets(return_value=tracked)):
                with self.assertRaises(asyncio.TimeoutError):
                    await dns.resolve_ipv4("daemon.test", "127.0.0.1", timeout=.09, port=port)
        finally:
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        self.assertGreater(len(ticks), 5)
        self.assertGreaterEqual(tracked.sendto.call_count, 2)
        self.assertLessEqual(tracked.sendto.call_count, 3)
        tracked.close.assert_called_once()
        self.assertEqual(raw.fileno(), -1)

    async def test_numeric_address_needs_no_dns_socket(self):
        with patch.object(dns, "socket", sockets(side_effect=AssertionError("no DNS needed"))):
            self.assertEqual(await dns.resolve_ipv4("192.0.2.27"), "192.0.2.27")

    async def test_alias_followup_uses_its_own_matching_question(self):
        seen = []
        def respond(transport, query, address):
            host, _ = dns._name(query, 12)
            seen.append(host)
            records = [record(kind=5, data=name("target.test"))] if host == "daemon.test" else [record()]
            transport.sendto(reply(query, records), address)
        port = await self.server(respond)
        self.assertEqual(await dns.resolve_ipv4("daemon.test", "127.0.0.1", port=port), "127.0.0.1")
        self.assertEqual(seen, ["daemon.test", "target.test"])

    async def test_multicast_local_names_request_a_unicast_answer(self):
        class Socket:
            def setblocking(self, value):
                self.blocking = value
            def sendto(self, query, destination):
                self.query, self.destination = query, destination
                return len(query)
            def recvfrom(self, limit):
                return reply(self.query), ("192.0.2.9", 5353)
            def close(self):
                self.closed = True
        stream = Socket()
        with patch.object(dns, "socket", sockets(return_value=stream)):
            self.assertEqual(await dns.resolve_ipv4("daemon.local"), "127.0.0.1")
        self.assertEqual(stream.destination, ("224.0.0.251", 5353))
        self.assertTrue(stream.query.endswith(b"\x80\x01"))
        self.assertTrue(stream.closed)

    async def test_invalid_hosts_or_unconfigured_dns_fail_without_a_socket(self):
        with patch.object(dns, "socket", sockets(side_effect=AssertionError("invalid query"))):
            for host in ("bad\r\nhost", "a" * 64 + ".test", "bad..host"):
                with self.assertRaises(ValueError):
                    await dns.resolve_ipv4(host, "127.0.0.1")
            with self.assertRaises(OSError):
                await dns.resolve_ipv4("daemon.test", "0.0.0.0")

    async def test_status_client_dns_timeout_then_recovers_and_keeps_http_host(self):
        silent_port = await self.server(lambda *args: None)
        dns_port = await self.server(lambda transport, query, address: transport.sendto(reply(query), address))
        requests = []
        async def http(reader, writer):
            requests.append(await reader.readuntil(b"\r\n\r\n"))
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}")
            await writer.drain()
            writer.close()
        server = await asyncio.start_server(http, "127.0.0.1", 0)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        port = server.sockets[0].getsockname()[1]
        client = net.StatusClient("daemon.test", port, "test-token")
        client.address_resolver = lambda host: dns.resolve_ipv4(host, "127.0.0.1", timeout=.06, port=silent_port)
        with self.assertRaises(net.NetworkUnavailable):
            await client.fetch_async()
        client.address_resolver = lambda host: dns.resolve_ipv4(host, "127.0.0.1", port=dns_port)
        self.assertEqual(await client.fetch_async(), {})
        self.assertIn(("Host: daemon.test:%d\r\n" % port).encode(), requests[0])
