"""Reset evidence survives a timer reset without changing reboot controls."""

import asyncio
import unittest
from unittest.mock import patch

import presto_path  # noqa: F401
import net
from reset_trace import (ResetTrace, REASON, MAGIC_ADDRESS, STAGE_ADDRESS,
                         MAGIC, CODES)


class ResetTraceTests(unittest.TestCase):
    def registers(self):
        # SDK/boot-ROM scratch registers must keep their exact values.
        return {REASON: 0, MAGIC_ADDRESS: 0, STAGE_ADDRESS: 0,
                0x400D801C: 12345, 0x400D8020: 67890}

    def test_native_stall_is_recovered_on_next_start(self):
        registers = self.registers()
        trace = ResetTrace(registers)
        trace.mark("touch")
        registers[REASON] = 1  # Hardware watchdog timer expired.
        restarted = ResetTrace(registers)
        self.assertEqual(restarted.error, "Watchdog_touch")
        self.assertEqual(restarted.previous_stage, "touch")
        self.assertEqual(registers[STAGE_ADDRESS], CODES["startup"])
        self.assertEqual(registers[0x400D801C], 12345)
        self.assertEqual(registers[0x400D8020], 67890)

    def test_software_reset_is_not_reported_as_watchdog_expiry(self):
        registers = self.registers()
        trace = ResetTrace(registers)
        trace.mark("net_conn")
        for reason in (0, 2):  # Power-on and software-forced reset.
            registers[REASON] = reason
            self.assertIsNone(ResetTrace(registers).error)

    def test_old_or_corrupt_scratch_data_is_not_used_as_a_stage(self):
        for magic, code in ((0, CODES["touch"]), (MAGIC, 0), (MAGIC, 999)):
            registers = self.registers()
            registers.update({REASON: 1, MAGIC_ADDRESS: magic, STAGE_ADDRESS: code})
            self.assertEqual(ResetTrace(registers).error, "Watchdog_unknown")

    def test_diagnostics_fail_open_on_an_unavailable_register_interface(self):
        trace = ResetTrace({})
        trace.mark("touch")
        self.assertIsNone(trace.registers)

    def test_only_fixed_operation_names_can_be_recorded(self):
        registers = self.registers()
        trace = ResetTrace(registers)
        trace.mark("Bearer secret http://private.invalid")
        self.assertEqual(registers[STAGE_ADDRESS], CODES["startup"])


class NetworkProgressTests(unittest.IsolatedAsyncioTestCase):
    async def test_native_dns_and_collection_have_their_own_reset_evidence(self):
        registers = {REASON: 0, MAGIC_ADDRESS: 0, STAGE_ADDRESS: 0}
        trace = ResetTrace(registers)
        client = net.StatusClient("host.invalid", 8787, "token")
        client.progress = trace.mark
        # Native diagnostic probes run while building the headers. The DNS
        # marker must replace that probe's marker before entering the socket.
        def diag():
            trace.mark("diag")
            return {}
        client.diag_provider = diag

        async def connect(host, port):
            self.assertEqual(registers[STAGE_ADDRESS], CODES["net_conn"])
            raise OSError(110)

        def collect():
            self.assertEqual(registers[STAGE_ADDRESS], CODES["gc"])

        with patch.object(asyncio, "open_connection", connect), \
                patch.object(net, "_collect", collect):
            with self.assertRaises(net.NetworkUnavailable):
                await client.fetch_async()

    async def test_a_broken_progress_probe_does_not_break_the_request(self):
        client = net.StatusClient("127.0.0.1", 1, "token")
        client.progress = lambda stage: (_ for _ in ()).throw(RuntimeError("probe"))
        with self.assertRaises(net.NetworkUnavailable):
            await client.fetch_async()
