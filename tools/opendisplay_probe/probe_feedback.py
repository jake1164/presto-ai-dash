"""RESEARCH PROBE 6: can the display itself acknowledge a key press (LED / buzzer)?

Reads which LEDs and buzzers the board config declares (read-only), then flashes
each LED once so you can see whether it is usable. It changes no configuration
and does not touch the panel. Stop live_worker.py first (one connection only).

  py -3.13 tools/opendisplay_probe/probe_feedback.py
"""

from __future__ import annotations

import argparse
import asyncio
import time

from opendisplay import LedFlashConfig

from common import add_target_args, mask, resolve_target
from probe_speed import open_device


async def main():
    ap = argparse.ArgumentParser()
    add_target_args(ap)
    args = ap.parse_args()
    address = await resolve_target(args.address, args.name)
    print(f"target {mask(address)}")
    dev = await open_device(address, None)
    try:
        cfg = dev.config
        leds, buzzers = list(cfg.leds), list(cfg.buzzers)
        print(f"LEDs declared: {len(leds)}   buzzers declared: {len(buzzers)}")
        for led in leds:
            print(f"  LED {led.instance_number}: type={led.led_type_enum} pins r/g/b/4th="
                  f"{led.led_1_r}/{led.led_2_g}/{led.led_3_b}/{led.led_4} flags=0x{led.led_flags:02x}")
        for b in buzzers:
            print(f"  buzzer {b.instance_number}: drive_pin={b.drive_pin}")
        for led in leds:
            # Colour byte encoding is not documented in the SDK; try a few values (RGB332-style guesses).
            for name, color in (("0xE0", 0xE0), ("0x1C", 0x1C), ("0x03", 0x03), ("0xFF", 0xFF)):
                print(f"  LED {led.instance_number}: single flash, colour byte {name} ... watch the display", flush=True)
                t = time.perf_counter()
                try:
                    await asyncio.wait_for(
                        dev.activate_led(led.instance_number, LedFlashConfig.single(color=color, flash_count=1)), 15)
                    print(f"    command returned after {time.perf_counter() - t:.2f}s")
                except Exception as e:  # noqa: BLE001
                    print(f"    FAILED: {type(e).__name__}: {e}")
                await asyncio.sleep(1.5)
        if not leds:
            print("No LED declared in the config, so there is no on-device press indicator over BLE.")
    finally:
        await dev.__aexit__(None, None, None)


if __name__ == "__main__":
    asyncio.run(main())
