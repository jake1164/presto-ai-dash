"""A tiny last-operation record in the RP2350's watchdog scratch registers.

The caller supplies the register interface; this module imports no hardware.
Scratch 0 and 1 survive a watchdog reset and are application storage. Scratch
4-7 belong to the SDK/boot ROM and are never touched. No filesystem writes,
addresses, credentials, payloads or exception text go into the record.

Register definitions: pico-sdk src/rp2350/hardware_regs/include/hardware/regs/
{addressmap,watchdog}.h. REASON TIMER (1) is distinct from FORCE (2), unlike
machine.reset_cause(), which calls both of them WDT_RESET on this platform.
"""

REASON = 0x400D8008
MAGIC_ADDRESS = 0x400D800C
STAGE_ADDRESS = 0x400D8010
MAGIC = 0x41494431  # AID1; versioned so arbitrary scratch contents are ignored.
STAGES = ("startup", "init", "wifi", "diag", "touch", "led", "draw",
          "net_conn", "net_send", "net_head", "net_body", "net_parse",
          "gc", "close", "idle", "update", "flash", "reboot", "payload",
          "shutdown", "dns")
CODES = {name: index + 1 for index, name in enumerate(STAGES)}


class ResetTrace:
    def __init__(self, registers):
        self.registers = registers
        self.error = None
        self.previous_stage = None
        try:
            if registers[REASON] & 1:
                self.error = "Watchdog_unknown"
                if registers[MAGIC_ADDRESS] == MAGIC:
                    code = registers[STAGE_ADDRESS]
                    if 1 <= code <= len(STAGES):
                        self.previous_stage = STAGES[code - 1]
                        self.error = "Watchdog_" + self.previous_stage
            registers[MAGIC_ADDRESS] = MAGIC
            self.mark("startup")
        except Exception:
            # Diagnostics must not stop a supported app on another runtime.
            self.registers = None

    def mark(self, stage):
        code = CODES.get(stage)
        if self.registers is not None and code is not None:
            try:
                self.registers[STAGE_ADDRESS] = code
            except Exception:
                self.registers = None
